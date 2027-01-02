(function () {
  "use strict";
  if (window.__wwdHealthTab) return;
  window.__wwdHealthTab = true;

  var BASE = "/desks-live";
  var SS_KEY = "wwd-health-pw";
  var TAB_ID = "wwd-health-tab-btn";
  var data = null;
  var section = "overview";
  var bloodFilter = "all";
  var sfTimer = null;
  var ageTimer = null;
  var syncTimer = null;
  var activePw = "";
  var lastGenAt = "";
  var lastCheckAt = 0;
  var unlocking = false;
  var modalSpec = null;
  var chartState = null;
  var chartResizeTimer = 0;
  var chartObserver = null;
  var historyRegistry = {};
  var syncWorker = null;
  var syncWorkerFailed = false;

  function esc(s) {
    return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  }

  function arr(v) { return Array.isArray(v) ? v : []; }
  function num(v) { if (v == null || v === "" || typeof v === "boolean") return null; var n = Number(v); return Number.isFinite(n) ? n : null; }
  function enr() { return (data && data.enrichment) || {}; }

  function fmtNum(n) {
    var v = num(n);
    if (v == null) return "—";
    var abs = Math.abs(v);
    if (abs >= 1e6) return v.toExponential(2);
    if (Math.abs(v - Math.round(v)) < 1e-9) return Math.round(v).toLocaleString("en-US");
    return v.toLocaleString("en-US", { maximumFractionDigits: 2 });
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

  window.__symFmtAgeTest = function () {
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

  function refreshAges() {
    var root = document.getElementById("wwd-health-root");
    if (!root || root.hidden) return;
    var els = root.querySelectorAll("[data-age-iso]");
    for (var i = 0; i < els.length; i++) els[i].textContent = fmtAge(els[i].getAttribute("data-age-iso"));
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

  function isStandalone() { return !!document.getElementById("wwd-health-standalone"); }

  function envelopeUrl() {
    if (isStandalone()) return new URL("locked/health/health.json", location.href).href;
    return BASE + "/locked/health/health.json";
  }

  async function loadAndDecrypt(pw) {
    var primary = envelopeUrl();
    var res = await fetch(primary + "?t=" + Date.now(), { cache: "no-store" });
    if (!res.ok) {
      var fallback = isStandalone()
        ? (BASE + "/locked/health/health.json")
        : new URL("locked/health/health.json", location.href).href;
      if (fallback !== primary) res = await fetch(fallback + "?t=" + Date.now(), { cache: "no-store" });
    }
    if (!res.ok) throw new Error("HTTP " + res.status);
    return decryptEnvelope(await res.json(), pw);
  }

  function syncStampUrl() {
    if (isStandalone()) return new URL("latest-health-sync.json", location.href).href;
    return BASE + "/latest-health-sync.json";
  }

  function ensureSyncWorker() {
    if (syncWorker || syncWorkerFailed) return syncWorker;
    try {
      var code = "self.onmessage=function(e){fetch(e.data,{cache:'no-store'}).then(function(r){if(!r.ok){self.postMessage(null);return null;}return r.json();}).then(function(j){if(j)self.postMessage(j);}).catch(function(){self.postMessage(null);});};";
      syncWorker = new Worker(URL.createObjectURL(new Blob([code], { type: "application/javascript" })));
      syncWorker.onmessage = function (ev) {
        var stamp = ev.data;
        if (!stamp || !data || !data.meta) return;
        var iso = stamp.snapshotIso || stamp.generatedAt || "";
        var cur = data.meta.snapshotIso || "";
        if (iso && iso !== cur && Date.parse(iso) > (Date.parse(cur) || 0)) pollLatest(false);
      };
    } catch (e) {
      syncWorkerFailed = true;
      syncWorker = null;
    }
    return syncWorker;
  }

  function pollSyncStamp() {
    var w = ensureSyncWorker();
    if (!w || !data || !activePw) return;
    try { w.postMessage(syncStampUrl()); } catch (e) { syncWorkerFailed = true; }
  }

  function isHealthUrl() {
    var t = (new URLSearchParams(location.search).get("tab") || "").toLowerCase();
    return t === "symbiosis" || t === "health" || t === "gesundheit";
  }
  function navEl() { return document.querySelector('nav[aria-label="Dashboard tabs"]'); }

  function styleTab(btn, on) {
    btn.setAttribute("aria-selected", on ? "true" : "false");
    btn.classList.toggle("wwd-health-on", on);
    var nav = navEl();
    var sibs = nav ? Array.prototype.filter.call(nav.querySelectorAll('[role="tab"]'), function (x) { return x.id !== TAB_ID; }) : [];
    var activeSib = sibs.filter(function (x) { return x.getAttribute("aria-selected") === "true"; })[0];
    var inactiveSib = sibs.filter(function (x) { return x.getAttribute("aria-selected") !== "true"; })[0];
    var src = on ? activeSib : inactiveSib;
    if (src) btn.className = src.className + (on ? " wwd-health-on" : "");
    else {
      btn.style.cssText = "border-radius:6px;border:1px solid " + (on ? "rgba(52,211,153,.6)" : "rgba(255,255,255,.1)") +
        ";padding:6px 12px;font-size:12px;font-weight:500;background:" + (on ? "rgba(52,211,153,.15)" : "transparent") +
        ";color:" + (on ? "#6ee7b7" : "#cbd5e1") + ";cursor:pointer";
    }
  }

  function ensureTab() {
    var nav = navEl();
    var btn = document.getElementById(TAB_ID);
    if (!nav) {
      if (btn) btn.remove();
      if (isStandalone()) openHealth(false);
      else syncOverlayWithUrl();
      return;
    }
    if (!btn || btn.parentNode !== nav) {
      if (btn) btn.remove();
      btn = document.createElement("button");
      btn.type = "button";
      btn.id = TAB_ID;
      btn.setAttribute("role", "tab");
      btn.textContent = "Symbiosis";
      btn.setAttribute("aria-label", "Symbiosis");
      btn.title = "Symbiosis";
      btn.addEventListener("click", function (e) {
        e.preventDefault();
        e.stopPropagation();
        openHealth(true);
      });
      var uw = Array.prototype.filter.call(nav.querySelectorAll("a"), function (a) { return /\/uw\/?$/.test(a.getAttribute("href") || ""); })[0];
      if (uw) nav.insertBefore(btn, uw); else nav.appendChild(btn);
    }
    styleTab(btn, isHealthUrl() || (isStandalone() && isHealthUrl()));
    syncOverlayWithUrl();
  }

  function overlay() {
    var stand = document.getElementById("wwd-health-standalone");
    var o = document.getElementById("wwd-health-root");
    if (!o) {
      o = document.createElement("div");
      o.id = "wwd-health-root";
      o.setAttribute("lang", "en");
      o.hidden = true;
      if (stand) stand.appendChild(o); else document.body.appendChild(o);
    } else if (stand && o.parentNode !== stand) {
      stand.appendChild(o);
    }
    if (!o._bound) {
      o.addEventListener("click", onRootClick);
      o.addEventListener("submit", onRootSubmit);
      o._bound = true;
    }
    return o;
  }

  var pageScrollSaved = null;

  function placeOverlay() {
    var o = document.getElementById("wwd-health-root");
    if (!o) return;
    o.style.top = "";
    o.style.left = "";
    o.style.right = "";
    o.style.bottom = "";
  }

  function openHealth(pushUrl) {
    if (pushUrl && !isHealthUrl()) {
      var u = new URL(location.href);
      u.searchParams.set("tab", "symbiosis");
      history.pushState({ wwdHealth: true }, "", u.pathname + u.search + u.hash);
    }
    var o = overlay();
    var wasOpen = !o.hidden;
    placeOverlay();
    o.hidden = false;
    if (!isStandalone()) {
      var opening = !document.documentElement.classList.contains("wwd-health-open");
      document.documentElement.classList.add("wwd-health-open");
      if (opening) {
        pageScrollSaved = window.scrollY || 0;
        window.scrollTo(0, 0);
      }
    }
    var btn = document.getElementById(TAB_ID);
    if (btn) styleTab(btn, true);
    if (!ageTimer) ageTimer = setInterval(refreshAges, 30000);
    if (!syncTimer) syncTimer = setInterval(function () { pollLatest(false); pollSyncStamp(); }, 60000);
    if (data) {
      if (!wasOpen || !o.querySelector(".wh-tabs")) render();
      if (!ldTimer) startLiveDayTimer();
      return;
    }
    if (wasOpen && (o.querySelector("#wh-unlock-form") || unlocking)) return;
    var saved = "";
    try { saved = sessionStorage.getItem(SS_KEY) || ""; } catch (e) {}
    if (saved) {
      unlocking = true;
      renderLock("Unlocking encrypted health payload…");
      loadAndDecrypt(saved).then(function (d) {
        unlocking = false;
        activePw = saved;
        data = d;
        lastGenAt = (d && d.meta && d.meta.generatedAt) || "";
        lastCheckAt = Date.now();
        render();
      }).catch(function () {
        unlocking = false;
        try { sessionStorage.removeItem(SS_KEY); } catch (e2) {}
        renderLock("");
      });
    } else renderLock("");
  }

  function stopSfTimer() { if (sfTimer) { clearInterval(sfTimer); sfTimer = null; } }

  function closeHealth() {
    if (isStandalone()) return;
    stopSfTimer();
    var o = document.getElementById("wwd-health-root");
    if (o) o.hidden = true;
    document.documentElement.classList.remove("wwd-health-open");
    if (pageScrollSaved != null) {
      var y = pageScrollSaved;
      pageScrollSaved = null;
      window.scrollTo(0, y);
    }
    var btn = document.getElementById(TAB_ID);
    if (btn) styleTab(btn, false);
  }

  function syncOverlayWithUrl() {
    if (isStandalone()) { openHealth(false); return; }
    if (isHealthUrl()) openHealth(false); else closeHealth();
  }

  function doLock() {
    stopSfTimer();
    data = null;
    activePw = "";
    lastGenAt = "";
    modalSpec = null;
    try { sessionStorage.removeItem(SS_KEY); } catch (e) {}
    renderLock("");
  }

  function renderLock(statusMsg) {
    stopLiveDayTimer();
    var o = overlay();
    o.innerHTML =
      '<div class="wh-app">' +
        '<div class="wh-lock">' +
          '<div class="wh-eyebrow">Encrypted Private Tab</div>' +
          '<h2>Symbiosis</h2>' +
          '<p class="wh-muted">Protected with its own PBKDF2-SHA256 + AES-256-GCM key. Trading dashboard credentials do not unlock this tab.</p>' +
          '<form class="wh-form" id="wh-unlock-form">' +
            '<input class="wh-input" id="wh-pw" type="password" autocomplete="current-password" placeholder="Symbiosis password" required/>' +
            '<button class="wh-submit" type="submit">Unlock Symbiosis</button>' +
            '<div class="wh-err" id="wh-err">' + esc(statusMsg || "") + '</div>' +
          '</form>' +
        '</div>' +
      '</div>';
    var inp = document.getElementById("wh-pw");
    if (inp) inp.focus();
  }

  function onRootSubmit(e) {
    var form = e.target;
    if (!form || form.id !== "wh-unlock-form") return;
    e.preventDefault();
    var inp = document.getElementById("wh-pw");
    var err = document.getElementById("wh-err");
    var pw = inp ? inp.value : "";
    if (!pw) return;
    if (err) err.textContent = "Decrypting…";
    loadAndDecrypt(pw).then(function (d) {
      activePw = pw;
      data = d;
      lastGenAt = (d && d.meta && d.meta.generatedAt) || "";
      lastCheckAt = Date.now();
      try { sessionStorage.setItem(SS_KEY, pw); } catch (ex) {}
      render();
    }).catch(function () {
      var er = document.getElementById("wh-err");
      if (er) er.textContent = "Incorrect password — decryption failed.";
      var field = document.getElementById("wh-pw");
      if (field) { field.value = ""; field.focus(); }
    });
  }

  function tone(st) {
    var s = String(st || "").toLowerCase().trim();
    if (["ok", "optimal", "synced", "active", "good", "excellent", "superior", "up"].indexOf(s) >= 0) return "ok";
    if (["prio", "priority", "critical", "high"].indexOf(s) >= 0) return "prio";
    if (["watch", "medium", "moderate", "caution", "optional"].indexOf(s) >= 0) return "watch";
    if (["pending", "gap", "insufficient"].indexOf(s) >= 0) return "pending";
    if (s.indexOf("recovery") >= 0) return "prio";
    if (s.indexOf("await") >= 0) return "pending";
    return "info";
  }

  function sevClass(s) {
    var k = String(s || "").toLowerCase();
    if (k === "critical") return "sev-critical";
    if (k === "high") return "sev-high";
    if (k === "medium") return "sev-medium";
    return tone(s);
  }
  function sevLabel(s) {
    var k = String(s || "").toLowerCase();
    if (k === "critical") return "Critical";
    if (k === "high") return "High";
    if (k === "medium") return "Medium";
    return s ? String(s) : "";
  }

  function strokeFor(st) {
    var t = tone(st);
    if (t === "prio") return "#fb7185";
    if (t === "watch") return "#fbbf24";
    if (t === "pending") return "#64748b";
    if (t === "info") return "#22d3ee";
    return "#34d399";
  }
  function safeColor(c, fb) { return /^#[0-9a-fA-F]{3,8}$/.test(String(c || "")) ? String(c) : (fb || "#22d3ee"); }

  function packExplain() {
    var out = { what: "", how: "", read: "", optimalForYou: "", improve: "", nextCheck: "", doctorNote: "" };
    for (var i = 0; i < arguments.length; i++) {
      var s = arguments[i];
      if (!s) continue;
      if (s.what) out.what = s.what;
      if (s.how) out.how = s.how;
      if (s.read) out.read = s.read;
      if (s.optLabel && !s.optimalForYou) out.optimalForYou = s.optLabel;
      if (s.optimalForYou) out.optimalForYou = s.optimalForYou;
      if (s.use) out.improve = s.use;
      if (s.improve) out.improve = s.improve;
      if (s.nextCheck) out.nextCheck = s.nextCheck;
      if (s.doctorFlag) out.doctorNote = s.doctorFlag;
      if (s.doctorNote) out.doctorNote = s.doctorNote;
    }
    return out;
  }

  function renderExplain(ex) {
    if (!ex) return "";
    var rows = [
      ["What it is", ex.what, ""],
      ["How it works", ex.how, ""],
      ["How to read it", ex.read, ""],
      ["Optimal for you", ex.optimalForYou || "—", "sym-opt"],
      ["How to improve", ex.improve, ""],
      ["Next check", ex.nextCheck, ""]
    ];
    if (ex.doctorNote) rows.push(["Doctor note", ex.doctorNote, "sym-docnote"]);
    var inner = rows.filter(function (r) { return r[2] === "sym-opt" || r[2] === "sym-docnote" || r[1]; }).map(function (r) {
      return '<div class="' + r[2] + '"><span class="sym-k">' + esc(r[0]) + '</span><p>' + esc(r[1] || "—") + '</p></div>';
    }).join("");
    return '<details class="sym-exp"><summary>Explain &amp; Optimal for You <span class="chev" aria-hidden="true">▾</span></summary><div class="sym-exp-grid">' + inner + '</div></details>';
  }

  function cleanPoints(points) {
    return arr(points).filter(function (p) { return p && num(p.v) != null; }).map(function (p) {
      var q = { d: p.d, v: num(p.v) };
      if (num(p.min) != null) q.min = num(p.min);
      if (num(p.max) != null) q.max = num(p.max);
      return q;
    });
  }

  function chartValues(pts) {
    var vals = [];
    pts.forEach(function (p) { vals.push(p.v); if (p.min != null) vals.push(p.min); if (p.max != null) vals.push(p.max); });
    return vals;
  }

  function extremeSvg(p, x, yOf) {
    if (p.min == null && p.max == null) return "";
    var lo = p.min != null ? p.min : p.v, hi = p.max != null ? p.max : p.v;
    return '<line x1="' + x.toFixed(1) + '" x2="' + x.toFixed(1) + '" y1="' + yOf(hi).toFixed(1) + '" y2="' + yOf(lo).toFixed(1) + '" stroke="#818cf8" stroke-opacity=".75" stroke-width="4" stroke-linecap="round"/>';
  }

  function emptySvg(msg) {
    return '<svg class="sym-spark-svg" viewBox="0 0 220 40" aria-hidden="true">' +
      '<rect x="1" y="8" width="218" height="16" rx="8" fill="none" stroke="#334155" stroke-dasharray="4 4"/>' +
      '<text x="110" y="20" text-anchor="middle" fill="#94a3b8" font-size="10">' + esc(msg || "Awaiting sync") + '</text></svg>';
  }

  function buildSparkSvg(points, optBand, status) {
    var w = 220, h = 40, pad = 4;
    var color = strokeFor(status);
    var pts = cleanPoints(points);
    if (!pts.length) return emptySvg("Awaiting sync");
    var vals = chartValues(pts);
    var minV = Math.min.apply(null, vals);
    var maxV = Math.max.apply(null, vals);
    if (optBand && optBand.length === 2 && num(optBand[0]) != null && num(optBand[1]) != null) {
      minV = Math.min(minV, Number(optBand[0]), Number(optBand[1]));
      maxV = Math.max(maxV, Number(optBand[0]), Number(optBand[1]));
    }
    if (minV === maxV) { minV -= 1; maxV += 1; }
    var span = maxV - minV;
    minV -= span * 0.12; maxV += span * 0.12; span = maxV - minV;
    function yOf(v) { return h - pad - ((v - minV) / span) * (h - pad * 2); }
    var band = "";
    if (optBand && optBand.length === 2 && num(optBand[0]) != null && num(optBand[1]) != null) {
      var lo = Math.min(Number(optBand[0]), Number(optBand[1]));
      var hi = Math.max(Number(optBand[0]), Number(optBand[1]));
      var y1 = yOf(hi), y2 = yOf(lo);
      if (hi === lo) band = '<line x1="0" y1="' + y1.toFixed(1) + '" x2="' + w + '" y2="' + y1.toFixed(1) + '" stroke="rgba(52,211,153,.8)" stroke-width="1.2"/>';
      else band = '<rect x="0" y="' + y1.toFixed(1) + '" width="' + w + '" height="' + Math.max(2, y2 - y1).toFixed(1) + '" fill="rgba(52,211,153,.16)"/>';
    }
    if (pts.length === 1) {
      var cy = yOf(vals[0]);
      return '<svg class="sym-spark-svg" viewBox="0 0 ' + w + ' ' + h + '" aria-hidden="true">' + band + extremeSvg(pts[0], w / 2, yOf) +
        '<line x1="8" y1="' + cy.toFixed(1) + '" x2="' + (w - 8) + '" y2="' + cy.toFixed(1) + '" stroke="' + color + '" stroke-opacity=".4" stroke-width="1.2" stroke-dasharray="3 3"/>' +
        '<circle cx="' + (w / 2).toFixed(1) + '" cy="' + cy.toFixed(1) + '" r="3.6" fill="' + color + '"/></svg>';
    }
    var d = pts.map(function (p, i) {
      var x = pad + (i / (pts.length - 1)) * (w - pad * 2);
      var y = yOf(p.v);
      return (i ? "L" : "M") + x.toFixed(1) + "," + y.toFixed(1);
    }).join(" ");
    var last = pts[pts.length - 1];
    var lx = w - pad, ly = yOf(last.v);
    return '<svg class="sym-spark-svg" viewBox="0 0 ' + w + ' ' + h + '" aria-hidden="true">' + band + pts.map(function (p, i) { return extremeSvg(p, pad + (i / (pts.length - 1)) * (w - pad * 2), yOf); }).join("") +
      '<path d="' + d + '" fill="none" stroke="' + color + '" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>' +
      '<circle cx="' + lx.toFixed(1) + '" cy="' + ly.toFixed(1) + '" r="3" fill="' + color + '"/></svg>';
  }

  function parseRange(label) {
    if (!label) return null;
    var s = String(label).replace(/,/g, "");
    var m = s.match(/(-?\d+(?:\.\d+)?)\s*[–—-]\s*(-?\d+(?:\.\d+)?)/);
    if (m) return { lo: +m[1], hi: +m[2] };
    m = s.match(/[≥>]\s*(-?\d+(?:\.\d+)?)/);
    if (m) return { lo: +m[1], hi: null };
    m = s.match(/[≤<]\s*(-?\d+(?:\.\d+)?)/);
    if (m) return { lo: null, hi: +m[1] };
    return null;
  }

  function buildRangeSvg(value, opt, std, status) {
    var v = num(value);
    if (v == null) return emptySvg("No value");
    var vals = [v];
    if (opt && num(opt[0]) != null) vals.push(Number(opt[0]));
    if (opt && num(opt[1]) != null) vals.push(Number(opt[1]));
    if (std && std.lo != null) vals.push(std.lo);
    if (std && std.hi != null) vals.push(std.hi);
    var minV = Math.min.apply(null, vals);
    var maxV = Math.max.apply(null, vals);
    if (std && std.lo == null) minV = Math.min(minV, 0);
    if (std && std.hi == null) maxV = Math.max(maxV, v * 1.2, ((std && std.lo) || 0) * 1.45, minV + 1);
    if (minV === maxV) { minV -= 1; maxV += 1; }
    var span = maxV - minV;
    minV -= span * 0.06; maxV += span * 0.06; span = maxV - minV;
    function xOf(n) { return Math.max(0, Math.min(100, ((n - minV) / span) * 100)); }
    var stdRect = "";
    if (std && std.lo != null && std.hi != null) {
      var x1 = xOf(Math.min(std.lo, std.hi)), x2 = xOf(Math.max(std.lo, std.hi));
      stdRect = '<rect x="' + x1.toFixed(2) + '" y="12" width="' + Math.max(0.8, x2 - x1).toFixed(2) + '" height="12" fill="rgba(129,140,248,.35)"/>';
    } else if (std && std.hi != null && std.lo == null) {
      stdRect = '<rect x="0" y="12" width="' + xOf(std.hi).toFixed(2) + '" height="12" fill="rgba(129,140,248,.35)"/>';
    } else if (std && std.lo != null && std.hi == null) {
      var xs = xOf(std.lo);
      stdRect = '<rect x="' + xs.toFixed(2) + '" y="12" width="' + Math.max(0.8, 100 - xs).toFixed(2) + '" height="12" fill="rgba(129,140,248,.35)"/>';
    }
    var optRect = "";
    if (opt && num(opt[0]) != null && num(opt[1]) != null) {
      var a = xOf(Math.min(Number(opt[0]), Number(opt[1])));
      var b = xOf(Math.max(Number(opt[0]), Number(opt[1])));
      if (a === b) optRect = '<line x1="' + a.toFixed(2) + '" y1="10" x2="' + a.toFixed(2) + '" y2="26" stroke="#34d399" stroke-width="1.4" vector-effect="non-scaling-stroke"/>';
      else optRect = '<rect x="' + a.toFixed(2) + '" y="12" width="' + Math.max(0.8, b - a).toFixed(2) + '" height="12" fill="rgba(52,211,153,.55)"/>';
    }
    var vx = xOf(v);
    var color = strokeFor(status);
    return '<svg class="sym-range-svg" viewBox="0 0 100 36" preserveAspectRatio="none" aria-hidden="true">' +
      '<rect x="0" y="12" width="100" height="12" rx="1" fill="rgba(255,255,255,.05)"/>' +
      stdRect + optRect +
      '<line x1="' + vx.toFixed(2) + '" y1="6" x2="' + vx.toFixed(2) + '" y2="30" stroke="' + color + '" stroke-width="1.3" vector-effect="non-scaling-stroke"/>' +
      '</svg>';
  }

  function buildScatterSvg(points, w, h) {
    w = w || 220; h = h || 64;
    var pts = arr(points).filter(function (p) { return num(p.x) != null && num(p.y) != null; });
    if (pts.length < 2) return emptySvg("Awaiting pairs");
    var xs = pts.map(function (p) { return Number(p.x); });
    var ys = pts.map(function (p) { return Number(p.y); });
    var minX = Math.min.apply(null, xs), maxX = Math.max.apply(null, xs);
    var minY = Math.min.apply(null, ys), maxY = Math.max.apply(null, ys);
    if (minX === maxX) { minX -= 1; maxX += 1; }
    if (minY === maxY) { minY -= 1; maxY += 1; }
    var sx = maxX - minX, sy = maxY - minY, pad = 8;
    function X(v) { return pad + ((v - minX) / sx) * (w - pad * 2); }
    function Y(v) { return h - pad - ((v - minY) / sy) * (h - pad * 2); }
    var n = pts.length, sx1 = 0, sy1 = 0, sxx = 0, sxy = 0;
    for (var i = 0; i < n; i++) { sx1 += xs[i]; sy1 += ys[i]; sxx += xs[i] * xs[i]; sxy += xs[i] * ys[i]; }
    var den = n * sxx - sx1 * sx1;
    var line = "";
    if (den) {
      var slope = (n * sxy - sx1 * sy1) / den;
      var icept = (sy1 - slope * sx1) / n;
      line = '<line x1="' + X(minX).toFixed(1) + '" y1="' + Y(slope * minX + icept).toFixed(1) + '" x2="' + X(maxX).toFixed(1) + '" y2="' + Y(slope * maxX + icept).toFixed(1) + '" stroke="#818cf8" stroke-width="1.6" stroke-linecap="round"/>';
    }
    var dots = pts.map(function (p) {
      return '<circle cx="' + X(p.x).toFixed(1) + '" cy="' + Y(p.y).toFixed(1) + '" r="2.5" fill="#22d3ee"/>';
    }).join("");
    return '<svg class="sym-spark-svg" viewBox="0 0 ' + w + ' ' + h + '" aria-hidden="true">' + line + dots + '</svg>';
  }

  function buildModalChartSvg(spec) {
    var w = 640, h = 240, padL = 52, padR = 14, padT = 16, padB = 32;
    var color = strokeFor(spec.status);
    var pts = cleanPoints(spec.points);
    if (!pts.length) {
      return '<svg viewBox="0 0 ' + w + ' ' + h + '" role="img" aria-label="Empty chart">' +
        '<text x="' + (w / 2) + '" y="' + (h / 2) + '" text-anchor="middle" fill="#94a3b8" font-size="14">' + esc(spec.empty || "No readings synced yet") + '</text></svg>';
    }
    var vals = chartValues(pts);
    var minV = Math.min.apply(null, vals), maxV = Math.max.apply(null, vals);
    var band = spec.optBand;
    if (band && band.length === 2 && num(band[0]) != null && num(band[1]) != null) {
      minV = Math.min(minV, Number(band[0]), Number(band[1]));
      maxV = Math.max(maxV, Number(band[0]), Number(band[1]));
    }
    if (minV === maxV) { minV -= 1; maxV += 1; }
    var span = maxV - minV;
    minV -= span * 0.12; maxV += span * 0.12; span = maxV - minV;
    function xOf(i) { return pts.length === 1 ? padL + (w - padL - padR) / 2 : padL + (i / (pts.length - 1)) * (w - padL - padR); }
    function yOf(v) { return h - padB - ((v - minV) / span) * (h - padT - padB); }
    var grid = "";
    for (var g = 0; g <= 4; g++) {
      var gv = minV + (span * g) / 4;
      var gy = yOf(gv);
      grid += '<line x1="' + padL + '" y1="' + gy.toFixed(1) + '" x2="' + (w - padR) + '" y2="' + gy.toFixed(1) + '" stroke="rgba(255,255,255,.07)"/>' +
        '<text x="' + (padL - 6) + '" y="' + (gy + 3).toFixed(1) + '" text-anchor="end" fill="#64748b" font-size="10">' + esc(fmtNum(gv)) + '</text>';
    }
    var bandSvg = "";
    if (band && band.length === 2 && num(band[0]) != null && num(band[1]) != null) {
      var yHi = yOf(Math.max(Number(band[0]), Number(band[1])));
      var yLo = yOf(Math.min(Number(band[0]), Number(band[1])));
      bandSvg = '<rect x="' + padL + '" y="' + yHi.toFixed(1) + '" width="' + (w - padL - padR) + '" height="' + Math.max(2, yLo - yHi).toFixed(1) + '" fill="rgba(52,211,153,.16)"/>' +
        '<text x="' + (w - padR - 4) + '" y="' + Math.max(14, yHi + 12).toFixed(1) + '" text-anchor="end" fill="#34d399" font-size="10">Optimal band</text>';
    }
    var path = "", dots = "", labels = "";
    var step = Math.max(1, Math.ceil(pts.length / 6));
    for (var i = 0; i < pts.length; i++) {
      var px = xOf(i), py = yOf(pts[i].v);
      path += (i ? "L" : "M") + px.toFixed(1) + "," + py.toFixed(1) + " ";
      dots += '<circle cx="' + px.toFixed(1) + '" cy="' + py.toFixed(1) + '" r="' + (pts.length > 18 ? 2.4 : 3.6) + '" fill="' + color + '"/>';
      if (pts.length <= 8 || i === 0 || i === pts.length - 1 || i % step === 0) {
        labels += '<text x="' + px.toFixed(1) + '" y="' + (h - 10) + '" text-anchor="middle" fill="#94a3b8" font-size="10">' + esc(String(pts[i].d).replace(/^20\d\d-/, "").slice(0, 16)) + '</text>';
      }
    }
    return '<svg viewBox="0 0 ' + w + ' ' + h + '" role="img">' + grid + bandSvg + pts.map(function (p, i) { return extremeSvg(p, xOf(i), yOf); }).join("") +
      (pts.length > 1 ? '<path d="' + path + '" fill="none" stroke="' + color + '" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/>' : "") +
      dots + labels + '</svg>';
  }

  function buildRecoverySvg(sf, nowHours) {
    var w = 680, h = 250, padL = 42, padR = 12, padT = 20, padB = 32;
    var minLog = Math.log10(0.33), maxLog = Math.log10(8760);
    function xOfH(hr) {
      var clamped = Math.max(0.33, Math.min(8760, hr));
      return padL + ((Math.log10(clamped) - minLog) / (maxLog - minLog)) * (w - padL - padR);
    }
    function yOfP(pct) { return h - padB - (Math.max(0, Math.min(100, pct)) / 100) * (h - padT - padB); }
    var grid = "";
    [0, 25, 50, 75, 100].forEach(function (pct) {
      var y = yOfP(pct);
      grid += '<line x1="' + padL + '" y1="' + y.toFixed(1) + '" x2="' + (w - padR) + '" y2="' + y.toFixed(1) + '" stroke="rgba(255,255,255,.07)"/>' +
        '<text x="' + (padL - 6) + '" y="' + (y + 3).toFixed(1) + '" text-anchor="end" fill="#64748b" font-size="10">' + pct + '</text>';
    });
    var ticks = [[0.33, "20m"], [24, "1d"], [168, "1w"], [720, "1m"], [2160, "3m"], [8760, "1y"]];
    var axis = ticks.map(function (tk) {
      var x = xOfH(tk[0]);
      return '<text x="' + x.toFixed(1) + '" y="' + (h - 8) + '" text-anchor="middle" fill="#94a3b8" font-size="10">' + tk[1] + '</text>';
    }).join("");
    var paths = arr(sf.tracks).map(function (tr) {
      var d = arr(tr.points).map(function (pt, idx) {
        return (idx ? "L" : "M") + xOfH(Number(pt[0])).toFixed(1) + "," + yOfP(Number(pt[1])).toFixed(1);
      }).join(" ");
      return '<path d="' + d + '" fill="none" stroke="' + safeColor(tr.color, "#22d3ee") + '" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round"/>';
    }).join("");
    var nowX = xOfH(Math.max(0.34, nowHours || 0.34));
    var marker = '<line x1="' + nowX.toFixed(1) + '" y1="' + padT + '" x2="' + nowX.toFixed(1) + '" y2="' + (h - padB) + '" stroke="#34d399" stroke-width="1.6" stroke-dasharray="4 3"/>' +
      '<text x="' + Math.min(w - 70, nowX + 6).toFixed(1) + '" y="' + (padT + 4) + '" fill="#6ee7b7" font-size="10">Now</text>';
    return '<svg class="sym-sf-svg" viewBox="0 0 ' + w + ' ' + h + '" role="img" aria-label="Recovery curves">' + grid + axis + paths + marker + '</svg>';
  }

  function chartZone() {
    var tz = (data && data.meta && data.meta.timezone) || "";
    var m = String(tz).match(/^[A-Za-z]+\/[A-Za-z_]+/);
    return m ? m[0] : "UTC";
  }

  function zonedParts(ms) {
    var o = { year: "", month: "", day: "", hour: "00", minute: "00", second: "00" };
    try {
      new Intl.DateTimeFormat("en-GB", {
        timeZone: chartZone(), year: "numeric", month: "2-digit", day: "2-digit",
        hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23"
      }).formatToParts(new Date(ms)).forEach(function (p) {
        if (p.type !== "literal") o[p.type] = p.value;
      });
    } catch (e) { return o; }
    if (o.hour === "24") o.hour = "00";
    return o;
  }

  function ymdFromMs(ms) {
    var p = zonedParts(ms);
    if (!p.year) return "";
    return p.year + "-" + p.month + "-" + p.day;
  }

  function offsetMs(ms) {
    var p = zonedParts(ms);
    if (!p.year) return 0;
    return Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute, +p.second) - ms;
  }

  function zonedMidnight(ymd) {
    var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(ymd || "");
    if (!m) return NaN;
    var utc = Date.UTC(+m[1], +m[2] - 1, +m[3]);
    var ms = utc;
    var i;
    for (i = 0; i < 4; i++) ms = utc - offsetMs(ms);
    var p = zonedParts(ms);
    if (p.year === m[1] && p.month === m[2] && p.day === m[3] && p.hour === "00" && p.minute === "00") return ms - (+p.second) * 1000;
    for (var h = -36; h <= 36; h++) {
      var t = utc + h * 3600000;
      var q = zonedParts(t);
      if (q.year === m[1] && q.month === m[2] && q.day === m[3] && q.hour === "00" && q.minute === "00") return t - (+q.second) * 1000;
    }
    return NaN;
  }

  function validYmd(ymd) {
    var ms = zonedMidnight(ymd);
    if (!Number.isFinite(ms)) return false;
    return ymdFromMs(ms + 12 * 3600000) === ymd;
  }

  function shiftDay(ymd, dir) {
    var mid = zonedMidnight(ymd);
    if (!Number.isFinite(mid)) return ymd;
    var p = zonedParts(mid + 12 * 3600000 + dir * 24 * 3600000);
    return p.year + "-" + p.month + "-" + p.day;
  }

  function todayInZone() {
    try {
      var s = new Intl.DateTimeFormat("en-CA", { timeZone: chartZone(), year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
      return validYmd(s) ? s : "";
    } catch (e) { return ""; }
  }

  function fmtNiceDay(ymd) {
    var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(ymd || "");
    if (!m) return String(ymd || "");
    var dt = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
    try { return new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" }).format(dt); }
    catch (e) { return ymd; }
  }

  function fmtClock(ms) {
    var p = zonedParts(ms);
    return (p.hour || "00") + ":" + (p.minute || "00");
  }

  function fmtStamp(ms) {
    return fmtNiceDay(ymdFromMs(ms)) + " " + fmtClock(ms);
  }

  function dayDiff(a, b) {
    var ms = zonedMidnight(b) - zonedMidnight(a);
    if (!Number.isFinite(ms)) return 99;
    return Math.round(ms / 86400000);
  }

  function looksLikeDate(d) { return /^\d{4}-\d{2}-\d{2}(?:[T\s].*)?$/.test(String(d || "")); }

  function calendarDayOf(raw) {
    var s = String(raw || "");
    if (/[T ]\d{2}:\d{2}/.test(s)) {
      var ms = Date.parse(s);
      if (Number.isNaN(ms)) return "";
      var day = ymdFromMs(ms);
      return validYmd(day) ? day : "";
    }
    var dayOnly = s.slice(0, 10);
    return validYmd(dayOnly) ? dayOnly : "";
  }

  function clientIntraday(rows) {
    var out = [];
    arr(rows).forEach(function (r, i) {
      if (!r) return;
      var t = r.t || r.startDate || r.start || r.time;
      var v = num(r.v != null ? r.v : r.value);
      if (v == null || typeof t !== "string" || !/[T ]\d{2}:\d{2}/.test(t)) return;
      var ms = Date.parse(t);
      if (Number.isNaN(ms)) return;
      out.push({ t: t, v: v, ms: ms, i: i });
    });
    out.sort(function (a, b) { return a.ms - b.ms || a.i - b.i; });
    var dedup = [];
    out.forEach(function (s) {
      if (dedup.length && dedup[dedup.length - 1].ms === s.ms) dedup[dedup.length - 1] = s;
      else dedup.push(s);
    });
    return dedup;
  }

  function hrPartsFrom(history) {
    var order = { Avg: 0, Min: 1, Max: 2, Latest: 3, Walk: 4 };
    var out = [];
    arr(history).forEach(function (p) {
      if (!p || num(p.v) == null) return;
      var m = String(p.d || "").match(/^(\d{4}-\d{2}-\d{2})(?:\s+(Avg|Min|Max|Latest|Walk))?$/i);
      if (!m || !validYmd(m[1])) return;
      var kind = m[2] ? m[2].charAt(0).toUpperCase() + m[2].slice(1).toLowerCase() : "Avg";
      out.push({ d: m[1], kind: kind, v: num(p.v) });
    });
    out.sort(function (a, b) { return a.d < b.d ? -1 : a.d > b.d ? 1 : (order[a.kind] || 0) - (order[b.kind] || 0); });
    return out;
  }

  function datedPoints(spec) {
    return cleanPoints(spec && spec.points).map(function (p) {
      var raw = String(p.d || "");
      var timed = /[T ]\d{2}:\d{2}/.test(raw);
      var ms = timed ? Date.parse(raw) : NaN;
      var day = calendarDayOf(raw);
      if (!day) return null;
      if (!timed || Number.isNaN(ms)) ms = zonedMidnight(day) + 12 * 3600000;
      if (!Number.isFinite(ms)) return null;
      var q = { raw: raw, day: day, ms: ms, v: p.v, timed: timed };
      if (p.min != null) q.min = p.min;
      if (p.max != null) q.max = p.max;
      return q;
    }).filter(Boolean).sort(function (a, b) { return a.ms - b.ms; });
  }

  function intraPoints(spec) {
    return clientIntraday(spec && spec.intraday).map(function (s) {
      var day = ymdFromMs(s.ms);
      if (!validYmd(day)) return null;
      return { raw: s.t, day: day, ms: s.ms, v: s.v, timed: true };
    }).filter(Boolean);
  }

  function aggregateFrom(samples) {
    var by = {};
    samples.forEach(function (s) {
      if (!by[s.day]) by[s.day] = [];
      by[s.day].push(s.v);
    });
    return Object.keys(by).sort().map(function (day) {
      var vals = by[day];
      var sum = 0;
      vals.forEach(function (v) { sum += v; });
      var q = { raw: day, day: day, ms: zonedMidnight(day) + 12 * 3600000, v: sum / vals.length, timed: false, aggregated: true };
      if (vals.length > 1) {
        q.min = Math.min.apply(null, vals);
        q.max = Math.max.apply(null, vals);
      }
      return q;
    });
  }

  function isTimeSeries(spec) {
    if (!spec || spec.kind === "scatter" || spec.kind === "range" || spec.kind === "curves") return false;
    var pts = cleanPoints(spec.points);
    var intra = clientIntraday(spec.intraday);
    if (!pts.length && !intra.length && !arr(spec.hrParts).length) return false;
    if (pts.length && !pts.every(function (p) { return looksLikeDate(p.d); })) return false;
    if (pts.length && !pts.every(function (p) { return !!calendarDayOf(p.d); })) return false;
    return true;
  }

  function padMs(bounds) {
    var span = Math.max(bounds.max - bounds.min, 86400000);
    return Math.min(2 * 86400000, Math.max(6 * 3600000, span * 0.06));
  }

  function anchorEnd(bounds) {
    var today = todayInZone();
    var anchor = today && today > bounds.last ? today : bounds.last;
    var end = zonedMidnight(shiftDay(anchor, 1));
    return Number.isFinite(end) ? end : bounds.max;
  }

  // Midnight after the latest day that actually has a reading.
  function readingEnd(bounds) {
    var end = zonedMidnight(shiftDay(bounds.last, 1));
    return Number.isFinite(end) ? end : bounds.max;
  }

  function presetWindow(key, bounds) {
    if (key === "all") {
      var pad = padMs(bounds);
      return { start: bounds.min - pad, end: bounds.max + pad };
    }
    var days = { "1d": 1, "1w": 7, "1m": 30, "3m": 90 }[key] || 1;
    var end = anchorEnd(bounds);
    if (key === "1d") {
      // 1D opens on the latest day with a reading, even when that day is before today.
      end = readingEnd(bounds);
    } else {
      var lastMs = zonedMidnight(bounds.last);
      if (Number.isFinite(lastMs) && lastMs < end - days * 86400000) end = readingEnd(bounds);
    }
    if (!Number.isFinite(end)) end = bounds.max;
    return { start: end - days * 86400000, end: end };
  }

  function clampFor(bounds, key) {
    var win = presetWindow(key, bounds);
    var pad = padMs(bounds);
    var far = anchorEnd(bounds);
    var max = Math.max(bounds.max + pad, win.end);
    if (Number.isFinite(far)) max = Math.max(max, far);
    return { min: Math.min(bounds.min - pad, win.start), max: max };
  }

  function seriesBounds(spec) {
    var days = [];
    datedPoints(spec).forEach(function (p) { days.push(p.day); });
    intraPoints(spec).forEach(function (p) { days.push(p.day); });
    arr(spec.hrParts).forEach(function (p) { if (validYmd(p.d)) days.push(p.d); });
    days.sort();
    if (!days.length) return null;
    var min = zonedMidnight(days[0]);
    var max = zonedMidnight(shiftDay(days[days.length - 1], 1));
    if (!Number.isFinite(min) || !Number.isFinite(max) || max <= min) return null;
    return { first: days[0], last: days[days.length - 1], min: min, max: max };
  }

  function minSpanMs() {
    return chartState && chartState.hasIntraday ? 30 * 60 * 1000 : 18 * 3600000;
  }

  function clampView(view) {
    var minS = minSpanMs();
    var maxS = Math.max(minS, chartState.clamp.max - chartState.clamp.min);
    var span = view.end - view.start;
    if (!Number.isFinite(span) || span <= 0) span = maxS;
    if (span < minS) span = minS;
    if (span > maxS) span = maxS;
    var start = view.start;
    var end = start + span;
    if (start < chartState.clamp.min) { start = chartState.clamp.min; end = start + span; }
    if (end > chartState.clamp.max) { end = chartState.clamp.max; start = end - span; }
    if (start < chartState.clamp.min) start = chartState.clamp.min;
    return { start: start, end: end };
  }

  function panBy(delta) {
    chartState.view = clampView({ start: chartState.view.start + delta, end: chartState.view.end + delta });
  }

  function zoomAround(factor, anchor) {
    var start = chartState.view.start;
    var end = chartState.view.end;
    var span = end - start;
    var next = span * factor;
    var minS = minSpanMs();
    var maxS = chartState.clamp.max - chartState.clamp.min;
    if (next < minS) next = minS;
    if (next > maxS) next = maxS;
    var ratio = (anchor - start) / span;
    if (!Number.isFinite(ratio)) ratio = 0.5;
    ratio = Math.max(0, Math.min(1, ratio));
    var ns = anchor - ratio * next;
    chartState.view = clampView({ start: ns, end: ns + next });
  }

  function applyPreset(key) {
    if (!chartState) return;
    chartState.preset = key;
    chartState.clamp = clampFor(chartState.bounds, key);
    chartState.view = clampView(presetWindow(key, chartState.bounds));
    paintTimeChart();
  }

  function doChartAct(act) {
    if (!chartState) return;
    if (act === "reset") { applyPreset(chartState.preset); return; }
    if (act === "prev" || act === "next") {
      var span = chartState.view.end - chartState.view.start;
      panBy((act === "prev" ? -1 : 1) * span);
    } else if (act === "zoomin") zoomAround(0.72, (chartState.view.start + chartState.view.end) / 2);
    else if (act === "zoomout") zoomAround(1.4, (chartState.view.start + chartState.view.end) / 2);
    paintTimeChart();
  }

  function niceScale(minV, maxV) {
    if (!Number.isFinite(minV) || !Number.isFinite(maxV)) { minV = 0; maxV = 1; }
    if (minV === maxV) { minV -= 1; maxV += 1; }
    var span = maxV - minV;
    minV -= span * 0.1;
    maxV += span * 0.1;
    var raw = (maxV - minV) / 4;
    var pow = Math.pow(10, Math.floor(Math.log10(Math.max(raw, 1e-9))));
    var err = raw / pow;
    var step = (err <= 1 ? 1 : err <= 2 ? 2 : err <= 2.5 ? 2.5 : err <= 5 ? 5 : 10) * pow;
    var lo = Math.floor(minV / step) * step;
    var hi = Math.ceil(maxV / step) * step;
    if (hi <= lo) hi = lo + step;
    var ticks = [];
    var n = Math.round((hi - lo) / step);
    var i;
    for (i = 0; i <= n && i < 8; i++) ticks.push(lo + i * step);
    return { lo: lo, hi: ticks.length ? ticks[ticks.length - 1] : hi, ticks: ticks };
  }

  function textWidth(text, fontSize, weight) {
    var s = String(text);
    var measured = 0;
    try {
      if (!textWidth.canvas) textWidth.canvas = document.createElement("canvas");
      var ctx = textWidth.canvas.getContext("2d");
      if (ctx) {
        ctx.font = (weight || 400) + " " + fontSize + "px ui-sans-serif, system-ui, sans-serif";
        measured = ctx.measureText(s).width;
      }
    } catch (e) { measured = 0; }
    if (!measured) measured = s.length * fontSize * 0.62;
    return Math.ceil(measured + 4);
  }

  function labelBox(x, y, anchor, est, font) {
    var left = anchor === "end" ? x - est : anchor === "middle" ? x - est / 2 : x;
    return { l: left, r: left + est, t: y - Math.ceil(font * 0.95), b: y + Math.ceil(font * 0.32) };
  }

  function boxesHit(a, b) {
    return a.l < b.r + 3 && a.r > b.l - 3 && a.t < b.b + 3 && a.b > b.t - 3;
  }

  function xTickList(start, end, innerWidth, dailyMarks) {
    var span = end - start;
    var out = [];
    var year = span > 120 * 86400000;
    var hourly = span <= 36 * 3600000;
    var sample = hourly ? "00:00" : (year ? "27 Dec 2026" : "27 Dec");
    var inner = innerWidth && innerWidth > 40 ? innerWidth : 640;
    var slot = textWidth(sample, 11, 400) + 12;
    var budget = Math.max(2, Math.min(hourly ? 8 : 6, Math.floor(inner / Math.max(28, slot))));
    if (hourly) {
      var hours = span / 3600000;
      var choices = [1, 2, 3, 4, 6, 8, 12];
      var stepH = 12;
      for (var ci = 0; ci < choices.length; ci++) {
        if (Math.ceil(hours / choices[ci]) <= budget) { stepH = choices[ci]; break; }
      }
      var day = ymdFromMs(start);
      var guard = 0;
      while (day && guard < 5) {
        var base = zonedMidnight(day);
        if (!Number.isFinite(base)) break;
        for (var h = 0; h < 24; h += stepH) {
          var ms = base + h * 3600000;
          if (ms >= start && ms <= end) out.push({ ms: ms, label: fmtClock(ms) });
        }
        if (base > end) break;
        day = shiftDay(day, 1);
        guard++;
      }
      return out;
    }
    var days = span / 86400000;
    var stepD = Math.max(1, Math.ceil(days / budget));
    // Daily readings are plotted at midday, so date labels sit at the same position.
    var cursor = ymdFromMs(start);
    for (var lead = 0; lead < 2 && cursor && zonedMidnight(cursor) + 12 * 3600000 < start; lead++) {
      cursor = shiftDay(cursor, 1);
    }
    // On longer ranges, prefer ticks that fall on days with recorded readings.
    if (dailyMarks && dailyMarks.length && stepD > 1) {
      var firstMark = dailyMarks[0].day;
      var offset = dayDiff(cursor, firstMark) % stepD;
      if (offset < 0) offset += stepD;
      for (var o = 0; o < offset; o++) cursor = shiftDay(cursor, 1);
    }
    var seen = {};
    var g = 0;
    while (cursor && g < 400) {
      var msDay = zonedMidnight(cursor) + 12 * 3600000;
      if (msDay >= end) break;
      if (msDay >= start && !seen[cursor]) {
        seen[cursor] = true;
        var label = fmtNiceDay(cursor).replace(/ \d{4}$/, "");
        if (year || cursor.slice(0, 4) !== ymdFromMs(end - 1).slice(0, 4)) label = fmtNiceDay(cursor);
        out.push({ ms: msDay, label: label, daily: true });
      }
      var next = cursor;
      for (var s = 0; s < stepD; s++) next = shiftDay(next, 1);
      if (next === cursor) break;
      cursor = next;
      g++;
    }
    return out;
  }

  function unitSuffix(spec) {
    return spec && spec.unit ? " " + spec.unit : "";
  }

  function pointLines(spec, p, extra) {
    var when = p.timed ? fmtStamp(p.ms) : fmtNiceDay(p.day);
    if (extra) when += " " + extra;
    var lines = [when, fmtNum(p.v) + unitSuffix(spec)];
    if (p.min != null || p.max != null) {
      lines.push((p.min != null ? "Min " + fmtNum(p.min) : "") + (p.min != null && p.max != null ? " · " : "") + (p.max != null ? "Max " + fmtNum(p.max) : ""));
    }
    return lines;
  }

  function valueInside(box, W, H, padL, padB) {
    return box.l >= Math.max(2, padL - 4) && box.r <= W - 2 && box.t >= 2 && box.b <= H - padB + 1;
  }

  function placeValueLabels(callouts, obstacles, W, H, padL, padB) {
    var occupied = obstacles.slice();
    var placed = [];
    var font = 11;
    for (var i = 0; i < callouts.length; i++) {
      var n = callouts[i];
      var est = textWidth(n.value, font, 650);
      var spot = null;
      var tries = [
        [0, -14, "middle"], [8, -12, "start"], [-8, -12, "end"],
        [8, 16, "start"], [-8, 16, "end"], [0, 18, "middle"],
        [16, -26, "start"], [-16, -26, "end"], [16, 30, "start"], [-16, 30, "end"],
        [8, -40, "start"], [-8, -40, "end"], [8, 44, "start"], [-8, 44, "end"],
        [24, -14, "start"], [-24, -14, "end"], [24, 18, "start"], [-24, 18, "end"],
        [0, -52, "middle"], [0, 56, "middle"], [32, -28, "start"], [-32, -28, "end"]
      ];
      for (var ti = 0; ti < tries.length && !spot; ti++) {
        var lx = n.x + tries[ti][0];
        var ly = n.y + tries[ti][1];
        var anchor = tries[ti][2];
        var box = labelBox(lx, ly, anchor, est, font);
        if (!valueInside(box, W, H, padL, padB)) continue;
        var bad = false;
        for (var oi = 0; oi < occupied.length; oi++) {
          if (boxesHit(box, occupied[oi])) { bad = true; break; }
        }
        if (!bad) spot = { x: lx, y: ly, anchor: anchor, box: box, text: n.value, fill: n.fill };
      }
      if (!spot) return null;
      occupied.push(spot.box);
      placed.push(spot);
    }
    return placed;
  }

  function placeAxisLabels(callouts, W, H, padB) {
    var font = 11;
    var occupied = [];
    var placed = [];
    callouts.forEach(function (n) {
      var est = textWidth(n.axis, font, 400);
      var anchor = "middle";
      var x = n.x;
      var left = x - est / 2;
      if (left < 2) { anchor = "start"; x = 2; left = 2; }
      if (left + est > W - 2) { anchor = "end"; x = W - 2; left = x - est; }
      var y = H - 11;
      var box = labelBox(x, y, anchor, est, font);
      var step = 0;
      while (step < 2) {
        var bad = false;
        for (var i = 0; i < occupied.length; i++) if (boxesHit(box, occupied[i])) bad = true;
        if (!bad && box.l >= 1 && box.r <= W - 1 && box.b <= H - 1 && box.t >= H - padB - 2) break;
        step++;
        y -= 13;
        box = labelBox(x, y, anchor, est, font);
      }
      occupied.push(box);
      placed.push({ x: x, y: y, anchor: anchor, text: n.axis, font: font });
    });
    return placed;
  }

  function paintTimeChart() {
    if (!chartState) return;
    var spec = chartState.spec;
    var view = chartState.view;
    var daily = datedPoints(spec);
    var samples = intraPoints(spec);
    var usingAgg = !daily.length;
    var source = usingAgg ? aggregateFrom(samples) : daily;
    var span = view.end - view.start;
    var dayLike = chartState.preset === "1d" || span <= 36 * 3600000;
    var visibleSamples = samples.filter(function (p) { return p.ms >= view.start && p.ms < view.end; });
    var mode = dayLike && visibleSamples.length ? "intraday" : dayLike ? "day" : "time";
    chartState.mode = mode;
    var selected = ymdFromMs((view.start + view.end) / 2);
    var color = strokeFor(spec.status);
    var hrColors = { Avg: color, Min: "#818cf8", Max: "#fb7185", Latest: "#22d3ee", Walk: "#fbbf24" };
    var plotted = [];
    if (mode === "intraday") plotted = visibleSamples;
    else if (mode === "time") plotted = source.filter(function (p) { return p.ms >= view.start && p.ms < view.end; });
    else if (arr(spec.hrParts).length) {
      plotted = arr(spec.hrParts).filter(function (p) { return p.d === selected; }).map(function (p) {
        return { raw: p.d + " " + p.kind, day: p.d, ms: zonedMidnight(p.d) + 12 * 3600000, v: p.v, timed: false, kind: p.kind };
      });
    } else {
      plotted = source.filter(function (p) { return p.day === selected; });
    }

    var countSeries = mode === "intraday" ? samples : source;
    var inView = mode === "day" ? plotted.length : countSeries.filter(function (p) { return p.ms >= view.start && p.ms < view.end; }).length;
    var resLabel = mode === "intraday" ? "Intraday samples" : (usingAgg || spec.aggregated ? "Daily means from intraday samples" : "Daily values");
    var cov = "No dated readings";
    if (countSeries.length) {
      cov = resLabel + " · " + fmtNiceDay(countSeries[0].day) + " – " + fmtNiceDay(countSeries[countSeries.length - 1].day) + " · " +
        countSeries.length + (countSeries.length === 1 ? " reading" : " readings");
      if (inView !== countSeries.length) cov += " · " + inView + " in view";
    }
    var dayNote = "";
    if (mode === "day") {
      var title = spec.title || "this metric";
      if (!plotted.length) dayNote = "No reading is stored for " + fmtNiceDay(selected) + ".";
      if (!chartState.hasIntraday) {
        var honest = arr(spec.hrParts).length
          ? "No intraday samples are stored for " + title + ". Avg, Min, Max, Latest, and Walk are labelled daily summaries, not a time-of-day trace."
          : "No intraday samples are stored for " + title + ". Only one daily value is available per day.";
        dayNote = dayNote ? dayNote + " " + honest : honest;
      } else if (!visibleSamples.length && plotted.length) {
        dayNote = "No intraday samples on " + fmtNiceDay(selected) + ". Showing the daily value.";
      }
    }

    var covEl = document.getElementById("sym-coverage");
    if (covEl) covEl.textContent = cov;
    var noteEl = document.getElementById("sym-daynote");
    if (noteEl) {
      noteEl.hidden = !dayNote;
      noteEl.textContent = dayNote;
    }
    document.querySelectorAll("#sym-modal-bg [data-range]").forEach(function (btn) {
      btn.setAttribute("aria-pressed", btn.getAttribute("data-range") === chartState.preset ? "true" : "false");
    });

    var plotEl = document.getElementById("sym-plot");
    var cssW = plotEl ? plotEl.clientWidth : 0;
    if (!cssW || cssW < 64) cssW = 720;
    var W = Math.floor(cssW);
    var narrow = W < 560;
    // Coordinate width matches CSS pixels, so an 11px font stays about 11px on screen.
    // Phone charts are taller; desktop stays near the previous 292px frame.
    var H = narrow ? 280 : 292;
    var padT = 22, padB = 40;
    var vals = [];
    plotted.forEach(function (p) {
      vals.push(p.v);
      if (p.min != null) vals.push(p.min);
      if (p.max != null) vals.push(p.max);
    });
    var band = spec.optBand;
    var hasBand = band && band.length === 2 && num(band[0]) != null && num(band[1]) != null;
    if (hasBand) vals.push(Number(band[0]), Number(band[1]));
    if (!vals.length) vals = [0, 1];
    var scale = niceScale(Math.min.apply(null, vals), Math.max.apply(null, vals));
    var widestY = 0;
    scale.ticks.forEach(function (tv) { widestY = Math.max(widestY, textWidth(fmtNum(tv), 11, 400)); });
    var padL = Math.ceil(widestY + 10);
    if (padL < (narrow ? 32 : 46)) padL = narrow ? 32 : 46;
    var padCap = Math.floor(W * 0.34);
    if (padL > padCap) padL = Math.max(narrow ? 32 : 46, padCap);
    var padR = narrow ? 10 : 16;
    chartState.geom = { w: W, h: H, padL: padL, padR: padR, padT: padT, padB: padB };
    function yOf(v) {
      return padT + (1 - (v - scale.lo) / (scale.hi - scale.lo)) * (H - padT - padB);
    }
    function xOfTime(ms) {
      return padL + ((ms - view.start) / (view.end - view.start)) * (W - padL - padR);
    }
    var yHi = 0, yLo = 0;
    if (hasBand) {
      yHi = yOf(Math.max(Number(band[0]), Number(band[1])));
      yLo = yOf(Math.min(Number(band[0]), Number(band[1])));
    }
    var svg = '<svg viewBox="0 0 ' + W + ' ' + H + '" width="' + W + '" height="' + H + '" preserveAspectRatio="xMinYMin meet" role="img">';
    svg += '<defs><clipPath id="sym-plot-clip"><rect x="' + padL + '" y="' + padT + '" width="' + (W - padL - padR) + '" height="' + (H - padT - padB) + '"/></clipPath></defs>';
    scale.ticks.forEach(function (tv) {
      var gy = yOf(tv);
      svg += '<line x1="' + padL + '" y1="' + gy.toFixed(1) + '" x2="' + (W - padR) + '" y2="' + gy.toFixed(1) + '" stroke="rgba(255,255,255,.08)"/>';
      svg += '<text class="sym-axis-label" x="' + (padL - 6) + '" y="' + (gy + 3).toFixed(1) + '" text-anchor="end" fill="#93a0b4" font-size="11">' + esc(fmtNum(tv)) + "</text>";
    });
    if (spec.unit) svg += '<text class="sym-axis-label" x="' + padL + '" y="14" fill="#93a0b4" font-size="11">' + esc(spec.unit) + "</text>";
    if (hasBand) {
      svg += '<rect x="' + padL + '" y="' + yHi.toFixed(1) + '" width="' + (W - padL - padR) + '" height="' + Math.max(2, yLo - yHi).toFixed(1) + '" fill="rgba(52,211,153,.16)"/>';
    }
    var ticks = mode === "day" ? [] : xTickList(view.start, view.end, W - padL - padR, plotted);
    var tickBoxes = [];
    ticks.forEach(function (tk) {
      var x = xOfTime(tk.ms);
      if (x < padL - 2 || x > W - padR + 2) return;
      var est = textWidth(tk.label, 11, 400);
      var anchor = x < padL + 24 ? "start" : x > W - padR - 24 ? "end" : "middle";
      if (tk.daily && x - est / 2 >= 1 && x + est / 2 <= W - 1) anchor = "middle";
      var box = labelBox(x, H - 12, anchor, est, 11);
      if (box.l < 1) { anchor = "start"; x = 2; box = labelBox(x, H - 12, anchor, est, 11); }
      if (box.r > W - 1) { anchor = "end"; x = W - 2; box = labelBox(x, H - 12, anchor, est, 11); }
      if (box.l < 1 || box.r > W - 1) return;
      var crowded = false;
      for (var ti = 0; ti < tickBoxes.length; ti++) if (boxesHit(box, tickBoxes[ti])) crowded = true;
      if (crowded) return;
      tickBoxes.push(box);
      svg += '<text class="sym-axis-label" x="' + x.toFixed(1) + '" y="' + (H - 12) + '" text-anchor="' + anchor + '" fill="#93a0b4" font-size="11">' + esc(tk.label) + "</text>";
    });
    svg += '<line id="sym-cross" x1="' + padL + '" x2="' + padL + '" y1="' + padT + '" y2="' + (H - padB) + '" stroke="#e2e8f0" stroke-opacity=".45" stroke-dasharray="3 3" visibility="hidden"/>';
    var hits = [];
    var dayCallouts = [];
    svg += '<g clip-path="url(#sym-plot-clip)">';
    if (mode !== "day" && plotted.length > 1) {
      var seg = [];
      var segs = [];
      plotted.forEach(function (p) {
        if (seg.length) {
          var prev = seg[seg.length - 1];
          var linked = mode === "intraday" ? (p.ms - prev.ms) > 0 && (p.ms - prev.ms) <= 2 * 3600000 : dayDiff(prev.day, p.day) === 1;
          if (!linked) { segs.push(seg); seg = []; }
        }
        seg.push(p);
      });
      if (seg.length) segs.push(seg);
      segs.forEach(function (group) {
        if (group.length < 2) return;
        var d = group.map(function (p, i) {
          return (i ? "L" : "M") + xOfTime(p.ms).toFixed(1) + "," + yOf(p.v).toFixed(1);
        }).join(" ");
        svg += '<path d="' + d + '" fill="none" stroke="' + color + '" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/>';
      });
    }
    if (mode === "time") {
      plotted.forEach(function (p) {
        if (p.min == null && p.max == null) return;
        var x = xOfTime(p.ms);
        svg += extremeSvg(p, x, yOf);
      });
    }
    plotted.forEach(function (p, i) {
      var x = mode === "day"
        ? (plotted.length === 1 ? padL + (W - padL - padR) / 2 : padL + ((i + 0.5) / plotted.length) * (W - padL - padR))
        : xOfTime(p.ms);
      var y = yOf(p.v);
      var fill = mode === "day" && p.kind ? (hrColors[p.kind] || color) : color;
      svg += '<circle class="sym-pt" cx="' + x.toFixed(1) + '" cy="' + y.toFixed(1) + '" r="4.5" fill="' + fill + '"/>';
      if (mode === "day") {
        var axis = p.kind || fmtNiceDay(p.day).replace(/ \d{4}$/, "");
        var valueLabel = p.kind ? p.kind + " " + fmtNum(p.v) : fmtNum(p.v);
        dayCallouts.push({ x: x, y: y, axis: axis, value: valueLabel, fill: fill });
      }
      hits.push({ x: x, y: y, lines: pointLines(spec, p, p.kind || "") });
    });
    if (!plotted.length) {
      var emptyMsg = mode === "day" ? "No reading on " + fmtNiceDay(selected) : "No readings in this window";
      svg += '<text x="' + (W / 2) + '" y="' + ((padT + H - padB) / 2) + '" text-anchor="middle" fill="#93a0b4" font-size="13">' + esc(emptyMsg) + "</text>";
    }
    svg += "</g>";
    // Day value labels and the date/kind names sit outside the plot clip.
    // Value labels also stay off the optimal-band label, each other, and the edges.
    var bandText = null;
    var valueSpots = null;
    if (dayCallouts.length || hasBand) {
      var bottomStrip = { l: -20, r: W + 20, t: H - padB + 2, b: H + 40 };
      var obstaclesBase = [bottomStrip];
      if (spec.unit) {
        var uw = textWidth(spec.unit, 11, 400);
        obstaclesBase.push({ l: padL - 2, r: padL + uw + 4, t: 0, b: 18 });
      }
      var bandChoices = [];
      if (hasBand) {
        var bFont = 11;
        var bEst = textWidth("Optimal band", bFont, 400);
        var yIn = Math.max(padT + bFont, Math.min(yHi + bFont + 1, H - padB - 8));
        var yAbove = Math.max(bFont + 2, yHi - 2);
        var xRight = W - padR - 2;
        var xLeft = padL + 2;
        bandChoices = [
          { x: xRight, y: yIn, anchor: "end", est: bEst },
          { x: xRight, y: yAbove, anchor: "end", est: bEst },
          { x: xLeft, y: yIn, anchor: "start", est: bEst },
          { x: xLeft, y: yAbove, anchor: "start", est: bEst }
        ];
      }
      if (dayCallouts.length) {
        var choiceList = bandChoices.length ? bandChoices : [null];
        for (var ci = 0; ci < choiceList.length && !valueSpots; ci++) {
          var choice = choiceList[ci];
          var obs = obstaclesBase.slice();
          if (choice) {
            var bBox = labelBox(choice.x, choice.y, choice.anchor, choice.est, 11);
            if (bBox.l < 2 || bBox.r > W - 2 || bBox.t < 2 || bBox.b > H - padB) continue;
            if (boxesHit(bBox, bottomStrip)) continue;
            obs.push(bBox);
          }
          var attempt = placeValueLabels(dayCallouts, obs, W, H, padL, padB);
          if (!attempt) continue;
          valueSpots = attempt;
          if (choice) bandText = choice;
        }
        if (!valueSpots) valueSpots = placeValueLabels(dayCallouts, obstaclesBase, W, H, padL, padB);
      }
      if (hasBand && !bandText && bandChoices.length) {
        for (var bi = 0; bi < bandChoices.length && !bandText; bi++) {
          var fallback = bandChoices[bi];
          var fb = labelBox(fallback.x, fallback.y, fallback.anchor, fallback.est, 11);
          if (fb.l >= 2 && fb.r <= W - 2 && fb.t >= 2 && fb.b <= H - padB) bandText = fallback;
        }
      }
    }
    if (bandText) {
      svg += '<text class="sym-band-label" x="' + bandText.x.toFixed(1) + '" y="' + bandText.y.toFixed(1) + '" text-anchor="' + bandText.anchor + '" fill="#34d399" font-size="11">Optimal band</text>';
    }
    (valueSpots || []).forEach(function (n) {
      svg += '<text class="sym-day-label sym-day-value" x="' + n.x.toFixed(1) + '" y="' + n.y.toFixed(1) + '" text-anchor="' + n.anchor + '" fill="' + n.fill + '" font-size="11" font-weight="650">' + esc(n.text) + "</text>";
    });
    if (dayCallouts.length) {
      placeAxisLabels(dayCallouts, W, H, padB).forEach(function (n) {
        svg += '<text class="sym-day-label sym-day-axis sym-axis-label" x="' + n.x.toFixed(1) + '" y="' + n.y.toFixed(1) + '" text-anchor="' + n.anchor + '" fill="#93a0b4" font-size="' + n.font + '">' + esc(n.text) + "</text>";
      });
    }
    svg += "</svg>";
    chartState.hits = hits;
    var host = document.getElementById("sym-svg-host");
    if (host) host.innerHTML = svg;
    var plot = document.getElementById("sym-plot");
    if (plot) {
      plot.setAttribute("data-start", String(Math.round(view.start)));
      plot.setAttribute("data-end", String(Math.round(view.end)));
      plot.setAttribute("data-mode", mode);
      plot.setAttribute("aria-label", (spec.title || "Chart") + ". " + cov);
    }
    var tableRows = mode === "intraday" ? visibleSamples : mode === "day" ? plotted : source.filter(function (p) { return p.ms >= view.start && p.ms < view.end; });
    var body = tableRows.slice().sort(function (a, b) { return b.ms - a.ms; }).slice(0, 14).map(function (p) {
      var label = p.kind ? fmtNiceDay(p.day) + " " + p.kind : (p.timed ? fmtStamp(p.ms) : fmtNiceDay(p.day));
      var fine = (p.min != null || p.max != null)
        ? '<div class="sym-fine">' + esc((p.min != null ? "Min " + fmtNum(p.min) : "") + (p.min != null && p.max != null ? " · " : "") + (p.max != null ? "Max " + fmtNum(p.max) : "")) + "</div>"
        : "";
      return "<tr><td>" + esc(label) + "</td><td>" + esc(fmtNum(p.v)) + esc(unitSuffix(spec)) + fine + "</td></tr>";
    }).join("");
    var slot = document.getElementById("sym-table-slot");
    if (slot) {
      slot.innerHTML = body ? '<table class="sym-table"><thead><tr><th>Point</th><th>Value</th></tr></thead><tbody>' + body + "</tbody></table>" : "";
    }
    var tip = document.getElementById("sym-tip");
    if (tip) tip.hidden = true;
    var cross = document.getElementById("sym-cross");
    if (cross) cross.setAttribute("visibility", "hidden");
  }

  function clientToSvg(clientX, clientY) {
    var svg = document.querySelector("#sym-plot svg");
    if (!svg) return null;
    var rect = svg.getBoundingClientRect();
    if (!rect.width || !rect.height) return null;
    var vb = svg.viewBox.baseVal;
    return {
      x: ((clientX - rect.left) / rect.width) * vb.width,
      y: ((clientY - rect.top) / rect.height) * vb.height
    };
  }

  function svgXToTime(x) {
    var g = chartState.geom;
    var inner = g.w - g.padL - g.padR;
    var u = (x - g.padL) / inner;
    return chartState.view.start + u * (chartState.view.end - chartState.view.start);
  }

  function nearestHit(x, y) {
    var best = null;
    var bestD = 48;
    arr(chartState && chartState.hits).forEach(function (h) {
      var d = Math.hypot(h.x - x, h.y - y);
      if (d < bestD) { best = h; bestD = d; }
    });
    return best;
  }

  function hideTip() {
    var tip = document.getElementById("sym-tip");
    if (tip) tip.hidden = true;
    var cross = document.getElementById("sym-cross");
    if (cross) cross.setAttribute("visibility", "hidden");
  }

  function showTip(clientX, clientY, hit) {
    var tip = document.getElementById("sym-tip");
    var plot = document.getElementById("sym-plot");
    if (!tip || !plot || !hit) return;
    tip.innerHTML = hit.lines.map(function (line) { return esc(line); }).join("<br>");
    tip.hidden = false;
    var rect = plot.getBoundingClientRect();
    var x = clientX - rect.left + 12;
    var y = clientY - rect.top + 12;
    tip.style.left = "0px";
    tip.style.top = "0px";
    var tw = tip.offsetWidth;
    var th = tip.offsetHeight;
    if (x + tw > rect.width - 4) x = clientX - rect.left - tw - 12;
    if (y + th > rect.height - 4) y = clientY - rect.top - th - 12;
    if (x < 4) x = 4;
    if (y < 4) y = 4;
    tip.style.left = x + "px";
    tip.style.top = y + "px";
    var cross = document.getElementById("sym-cross");
    if (cross) {
      cross.setAttribute("x1", hit.x.toFixed(1));
      cross.setAttribute("x2", hit.x.toFixed(1));
      cross.setAttribute("visibility", "visible");
    }
  }

  function bindPlot(plot) {
    var pointers = {};
    var gesture = null;
    function hoverAt(e, pin) {
      if (!chartState || !chartState.geom) return;
      var pt = clientToSvg(e.clientX, e.clientY);
      if (!pt) return;
      var hit = nearestHit(pt.x, pt.y);
      if (!hit) { if (!pin) hideTip(); return; }
      showTip(e.clientX, e.clientY, hit);
      chartState.tipPinned = !!pin;
    }
    plot.addEventListener("pointerdown", function (e) {
      if (!chartState) return;
      pointers[e.pointerId] = { x: e.clientX, y: e.clientY };
      try { plot.setPointerCapture(e.pointerId); } catch (err) {}
      var ids = Object.keys(pointers);
      if (ids.length === 1) {
        gesture = { x: e.clientX, y: e.clientY, lastY: e.clientY, start: chartState.view.start, end: chartState.view.end, axis: "", moved: false, pinch: 0 };
      } else if (ids.length >= 2 && gesture) {
        gesture.pinch = Math.hypot(pointers[ids[0]].x - pointers[ids[1]].x, pointers[ids[0]].y - pointers[ids[1]].y);
      }
    });
    plot.addEventListener("pointermove", function (e) {
      if (!chartState) return;
      if (pointers[e.pointerId]) pointers[e.pointerId] = { x: e.clientX, y: e.clientY };
      var ids = Object.keys(pointers);
      if (ids.length >= 2 && gesture && gesture.pinch) {
        var dist = Math.hypot(pointers[ids[0]].x - pointers[ids[1]].x, pointers[ids[0]].y - pointers[ids[1]].y);
        if (dist > 0) {
          zoomAround(gesture.pinch / dist, (chartState.view.start + chartState.view.end) / 2);
          gesture.pinch = dist;
          gesture.moved = true;
          paintTimeChart();
        }
        return;
      }
      if (gesture && pointers[e.pointerId]) {
        var dx = e.clientX - gesture.x;
        var dy = e.clientY - gesture.y;
        if (!gesture.axis && (Math.abs(dx) > 8 || Math.abs(dy) > 8)) gesture.axis = Math.abs(dx) >= Math.abs(dy) ? "x" : "y";
        if (gesture.axis === "y") {
          var bg = document.getElementById("sym-modal-bg");
          if (bg) bg.scrollTop -= e.clientY - gesture.lastY;
          gesture.lastY = e.clientY;
          gesture.moved = true;
          return;
        }
        if (gesture.axis === "x") {
          gesture.moved = true;
          var rect = plot.getBoundingClientRect();
          var width = Math.max(1, rect.width);
          var delta = -((e.clientX - gesture.x) / width) * (gesture.end - gesture.start);
          chartState.view = { start: gesture.start, end: gesture.end };
          panBy(delta);
          paintTimeChart();
          return;
        }
      }
      if (e.pointerType === "mouse" || e.pointerType === "pen") hoverAt(e, false);
    });
    plot.addEventListener("pointerup", function (e) {
      var was = gesture;
      delete pointers[e.pointerId];
      if (!Object.keys(pointers).length) {
        if (was && !was.moved) hoverAt(e, true);
        gesture = null;
      }
    });
    plot.addEventListener("pointercancel", function (e) {
      delete pointers[e.pointerId];
      if (!Object.keys(pointers).length) gesture = null;
    });
    plot.addEventListener("pointerleave", function () {
      if (!gesture && !(chartState && chartState.tipPinned)) hideTip();
    });
    plot.addEventListener("wheel", function (e) {
      if (!chartState || !chartState.geom) return;
      e.preventDefault();
      var pt = clientToSvg(e.clientX, e.clientY);
      var anchor = pt ? svgXToTime(pt.x) : (chartState.view.start + chartState.view.end) / 2;
      zoomAround(e.deltaY < 0 ? 0.82 : 1.22, anchor);
      paintTimeChart();
    }, { passive: false });
  }

  function scheduleChartPaint() {
    if (!chartState) return;
    window.clearTimeout(chartResizeTimer);
    chartResizeTimer = window.setTimeout(function () {
      if (!chartState) return;
      var plot = document.getElementById("sym-plot");
      var w = plot ? plot.clientWidth : 0;
      if (!w || w < 64) return;
      if (chartState.geom && Math.abs(w - chartState.geom.w) < 1) return;
      paintTimeChart();
    }, 80);
  }

  function watchChartPlot() {
    var plot = document.getElementById("sym-plot");
    if (!plot || typeof ResizeObserver !== "function") return;
    if (!chartObserver) chartObserver = new ResizeObserver(function () { scheduleChartPaint(); });
    else chartObserver.disconnect();
    chartObserver.observe(plot);
  }

  function openTimeModal(spec, restore) {
    var bounds = seriesBounds(spec);
    if (!bounds) return false;
    var preset = (restore && restore.preset) || "all";
    var view = null;
    if (restore && restore.start != null && restore.end != null) view = { start: restore.start, end: restore.end };
    chartState = {
      spec: spec,
      bounds: bounds,
      preset: preset,
      hasIntraday: intraPoints(spec).length > 0,
      hits: [],
      clamp: clampFor(bounds, preset),
      view: presetWindow(preset, bounds)
    };
    chartState.view = view ? clampView(view) : clampView(chartState.view);
    var ranges = [["1d", "1D", "Show 1 day"], ["1w", "1W", "Show 1 week"], ["1m", "1M", "Show 1 month"], ["3m", "3M", "Show 3 months"], ["all", "All", "Show all"]];
    var bg = document.getElementById("sym-modal-bg");
    bg.innerHTML =
      '<div class="sym-modal" role="dialog" aria-modal="true" aria-label="' + esc(spec.title || "Chart") + '">' +
        '<div class="sym-modal-hdr"><div><div class="wh-eyebrow">History &amp; Reference</div><h3>' + esc(spec.title || "Chart") + "</h3>" +
        '<div class="wh-muted">' + esc(spec.subtitle || "") + "</div></div>" +
        '<button type="button" class="sym-modal-close" id="sym-modal-x" aria-label="Close">×</button></div>' +
        '<div class="sym-timebar"><div class="sym-ranges" role="group" aria-label="Time range">' +
          ranges.map(function (r) {
            return '<button type="button" data-range="' + r[0] + '" aria-label="' + esc(r[2]) + '" aria-pressed="false">' + r[1] + "</button>";
          }).join("") +
        '</div><div class="sym-zoombar">' +
          '<button type="button" data-act="prev" aria-label="Previous window">‹</button>' +
          '<button type="button" data-act="next" aria-label="Next window">›</button>' +
          '<button type="button" data-act="zoomin" aria-label="Zoom in">+</button>' +
          '<button type="button" data-act="zoomout" aria-label="Zoom out">−</button>' +
          '<button type="button" data-act="reset" aria-label="Reset zoom">Reset</button>' +
        "</div></div>" +
        '<p class="sym-coverage" id="sym-coverage"></p>' +
        '<p class="sym-daynote" id="sym-daynote" hidden></p>' +
        '<div class="sym-plot" id="sym-plot" tabindex="0"><div id="sym-svg-host"></div><div class="sym-tip" id="sym-tip" hidden></div></div>' +
        (spec.optLabel ? '<p class="wh-muted">Optimal / reference: ' + esc(spec.optLabel) + "</p>" : "") +
        (spec.note ? '<p class="sym-fine">' + esc(spec.note) + "</p>" : "") +
        '<div id="sym-table-slot"></div>' +
      "</div>";
    bg.hidden = false;
    bindPlot(document.getElementById("sym-plot"));
    paintTimeChart();
    watchChartPlot();
    return true;
  }

  function regHist(id, spec) { historyRegistry[id] = spec; return id; }

  function sparkBtn(id, svg, label) {
    return '<button type="button" class="sym-spark" data-hist="' + esc(id) + '" aria-label="' + esc(label || "Open chart") + '">' + svg + '</button>';
  }

  function awaitBlock(msg) {
    return '<div class="sym-await">' + emptySvg("Awaiting sync") + '<p>' + esc(msg || "Waiting for the next sync.") + '</p></div>';
  }

  function pill(text, st) {
    if (!text) return "";
    return '<span class="sym-pill ' + esc(st || "info") + '">' + esc(text) + '</span>';
  }

  function openModal(id, restore) {
    var spec = historyRegistry[id];
    if (!spec) return;
    spec._id = id;
    modalSpec = spec;
    var bg = document.getElementById("sym-modal-bg");
    if (!bg) return;
    if (isTimeSeries(spec) && openTimeModal(spec, restore)) return;
    chartState = null;
    var chart = "";
    if (spec.kind === "scatter") chart = buildScatterSvg(spec.points, 640, 240);
    else if (spec.kind === "range") chart = buildRangeSvg(spec.value, spec.optBand, spec.std, spec.status);
    else if (spec.kind === "curves") chart = spec.curvesHtml || "";
    else chart = buildModalChartSvg(spec);
    var rows = "";
    if (spec.kind === "scatter") {
      rows = arr(spec.points).slice().reverse().slice(0, 12).map(function (p) {
        return "<tr><td>" + esc(p.d) + "</td><td>" + esc(fmtNum(p.x)) + "</td><td>" + esc(fmtNum(p.y)) + "</td></tr>";
      }).join("");
      rows = rows ? '<table class="sym-table"><thead><tr><th>Date</th><th>' + esc(spec.xLabel || "X") + '</th><th>' + esc(spec.yLabel || "Y") + '</th></tr></thead><tbody>' + rows + '</tbody></table>' : "";
    } else if (spec.kind !== "curves") {
      var pts = cleanPoints(spec.points);
      rows = pts.slice().reverse().slice(0, 14).map(function (p) {
        return "<tr><td>" + esc(p.d) + "</td><td>" + esc(fmtNum(p.v)) + (spec.unit ? " " + esc(spec.unit) : "") +
          (p.min != null || p.max != null ? '<div class="sym-fine">' + esc((p.min != null ? "Min " + fmtNum(p.min) : "") + (p.min != null && p.max != null ? " · " : "") + (p.max != null ? "Max " + fmtNum(p.max) : "")) + "</div>" : "") + "</td></tr>";
      }).join("");
      rows = rows ? '<table class="sym-table"><thead><tr><th>Point</th><th>Value</th></tr></thead><tbody>' + rows + '</tbody></table>' : "";
    }
    var legend = "";
    if (spec.kind === "range") {
      legend = '<div class="sym-legend"><span><i class="lg-opt"></i>Optimal for you</span><span><i class="lg-std"></i>Standard range</span></div>' +
        '<p class="sym-fine">1 measurement — retest adds trend</p>';
    }
    bg.innerHTML =
      '<div class="sym-modal" role="dialog" aria-modal="true" aria-label="' + esc(spec.title || "Chart") + '">' +
        '<div class="sym-modal-hdr"><div><div class="wh-eyebrow">History &amp; Reference</div><h3>' + esc(spec.title || "Chart") + '</h3>' +
        '<div class="wh-muted">' + esc(spec.subtitle || "") + '</div></div>' +
        '<button type="button" class="sym-modal-close" id="sym-modal-x" aria-label="Close">×</button></div>' +
        chart + legend +
        (spec.optLabel ? '<p class="wh-muted">Optimal / reference: ' + esc(spec.optLabel) + '</p>' : "") +
        (spec.note ? '<p class="sym-fine">' + esc(spec.note) + '</p>' : "") +
        rows +
      '</div>';
    bg.hidden = false;
  }

  function closeModal() {
    modalSpec = null;
    chartState = null;
    var bg = document.getElementById("sym-modal-bg");
    if (bg) { bg.hidden = true; bg.innerHTML = ""; }
  }

  function pollLatest(manual) {
    var root = document.getElementById("wwd-health-root");
    if (!data || !activePw || !root || root.hidden) return;
    if (!manual && document.visibilityState === "hidden") return;
    var btn = document.getElementById("wh-refresh-now");
    if (manual && btn) btn.textContent = "Syncing…";
    loadAndDecrypt(activePw).then(function (fresh) {
      lastCheckAt = Date.now();
      var newGen = (fresh && fresh.meta && fresh.meta.generatedAt) || "";
      var dayChanged = data && fresh && (JSON.stringify(fresh.liveDay || null) !== JSON.stringify(data.liveDay || null) || JSON.stringify(fresh.completedTasks || []) !== JSON.stringify(data.completedTasks || []));
      if (newGen !== lastGenAt || dayChanged) {
        var prev = root.scrollTop;
        data = fresh;
        lastGenAt = newGen;
        render({ keepModal: true });
        root.scrollTop = prev;
      } else {
        refreshAges();
        if (manual && btn) {
          btn.textContent = "Up to date";
          setTimeout(function () { var b = document.getElementById("wh-refresh-now"); if (b) b.textContent = "Sync"; }, 1600);
        }
      }
    }).catch(function () {
      if (manual && btn) {
        btn.textContent = "Retry";
        setTimeout(function () { var b = document.getElementById("wh-refresh-now"); if (b) b.textContent = "Sync"; }, 1800);
      }
    });
  }

  function todayIso() {
    var tz = (data && data.meta && data.meta.timezone) || "UTC";
    try {
      return new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
    } catch (e) { return new Date().toISOString().slice(0, 10); }
  }
  function fmtDay(d) {
    var m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(d || ""));
    if (!m) return String(d || "");
    var dt = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
    try { return new Intl.DateTimeFormat("en-GB", { weekday: "short", day: "2-digit", month: "short", year: "numeric", timeZone: "UTC" }).format(dt); }
    catch (e) { return m[1] + "-" + m[2] + "-" + m[3]; }
  }

  function ageSpan(iso) {
    if (!iso) return '<span class="sym-dot pending"></span> Awaiting sync';
    return '<span class="sym-dot"></span> <span data-age-iso="' + esc(iso) + '">' + esc(fmtAge(iso)) + '</span>';
  }

  /* ---------- smoke-free clock ---------- */
  function sfElapsedMs() {
    var sf = data && data.smokeFree;
    if (!sf || !sf.quitIso) return 0;
    var q = Date.parse(sf.quitIso);
    if (Number.isNaN(q)) return 0;
    return Math.max(0, Date.now() - q);
  }
  function sfParts(ms) {
    var totalSec = Math.floor(ms / 1000);
    return {
      d: Math.floor(totalSec / 86400),
      h: Math.floor((totalSec % 86400) / 3600),
      m: Math.floor((totalSec % 3600) / 60),
      s: totalSec % 60,
      hours: ms / 3600000
    };
  }
  function pad2(n) { return n < 10 ? "0" + n : String(n); }
  function fmtEur(ms, perDay, cur) {
    if (perDay == null || !Number.isFinite(Number(perDay))) return "—";
    var val = (ms / 86400000) * Number(perDay);
    var sym = cur || "";
    if (val < 10) return sym + val.toFixed(4);
    if (val < 1000) return sym + val.toFixed(2);
    return sym + val.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  }
  function activePhase(sf, hours) {
    var phs = arr(sf.phases);
    for (var i = 0; i < phs.length; i++) if (hours >= phs[i].minH && hours < phs[i].maxH) return phs[i];
    return phs.length ? phs[phs.length - 1] : null;
  }
  function nextMilestone(sf, hours) {
    var ms = arr(sf.milestones);
    for (var i = 0; i < ms.length; i++) if (hours < Number(ms[i].hours)) return ms[i];
    return null;
  }
  function tickSmokeFree() {
    var root = document.getElementById("wwd-health-root");
    if (!data || !data.smokeFree || !root || root.hidden) return;
    var sf = data.smokeFree;
    var pt = sfParts(sfElapsedMs());
    var eur = fmtEur(sfElapsedMs(), sf.costPerDayEur, sf.currency);
    var map = { "data-sf-d": String(pt.d), "data-sf-h": pad2(pt.h), "data-sf-m": pad2(pt.m), "data-sf-s": pad2(pt.s) };
    Object.keys(map).forEach(function (attr) {
      var el = root.querySelector("[" + attr + "]");
      if (el) el.textContent = map[attr];
    });
    root.querySelectorAll("[data-sf-eur]").forEach(function (el) { el.textContent = eur; });
    var gauges = arr(sf.gauges);
    gauges.forEach(function (g) {
      var gp = Math.max(0, Math.min(100, (pt.hours / Number(g.targetH || 1)) * 100));
      var bar = root.querySelector('[data-sf-gbar="' + g.id + '"]');
      var lab = root.querySelector('[data-sf-gpct="' + g.id + '"]');
      if (bar) bar.style.width = gp.toFixed(1) + "%";
      if (lab) lab.textContent = (gp >= 100 ? "100%" : gp.toFixed(gp < 10 ? 1 : 0) + "%");
    });
  }
  function startSfTimer() {
    stopSfTimer();
    if (!data || !data.smokeFree) return;
    sfTimer = setInterval(tickSmokeFree, 1000);
  }

  function computePracticeStats(pr) {
    var sessions = arr(pr && pr.sessions);
    var weekAgo = Date.now() - 7 * 86400000;
    var weekCount = 0;
    sessions.forEach(function (s) {
      var ts = Date.parse(String(s.date) + "T12:00:00");
      if (!Number.isNaN(ts) && ts >= weekAgo && ts <= Date.now() + 86400000) weekCount++;
    });
    var pts = sessions.map(function (s) { return { d: s.date, v: Number(s.durationMin || 0) }; });
    return { weekCount: weekCount, points: cleanPoints(pts), total: sessions.length, latest: sessions.length ? sessions[sessions.length - 1] : null };
  }

  /* ---------- sections ---------- */
  function cardShell(cls, inner) { return '<article class="sym-card ' + cls + '">' + inner + '</article>'; }

  // Small inline history/progress graphic for a single row.
  function rowSpark(key, title, points, status, optLabel, empty) {
    var pts = cleanPoints(points);
    var id = regHist(key, { title: title, points: pts, status: status || "info", optLabel: optLabel || "", empty: empty || "" });
    var svg = pts.length ? buildSparkSvg(pts, null, status || "info") : awaitBlock(empty || "No history logged yet");
    return '<div class="sym-row-spark">' + sparkBtn(id, svg, "Open " + title + " chart") + "</div>";
  }
  function rowExplain(ex) { return '<div class="sym-row-exp">' + renderExplain(packExplain(ex)) + "</div>"; }

  function renderOverview() {
    var e = enr();
    var rd = e.readiness || {};
    var html = renderLiveDay();
    var comps = arr(rd.components).map(function (c) {
      var pct = Math.max(0, Math.min(100, Number(c.subScore) || 0));
      var tn = tone(c.status);
      return '<div class="sym-comp-row"><div class="nm">' + esc(c.name) + '</div><div class="meta">' + esc(fmtNum(c.value)) + (c.unit ? " " + esc(c.unit) : "") + "</div>" +
        '<div class="sym-bar"><span class="' + tn + '" style="width:' + pct.toFixed(1) + '%"></span></div>' +
        '<div class="sym-sub">' + esc(c.optimal || "") + (c.weight != null ? " · weight " + Math.round(Number(c.weight) * 100) + "%" : "") + "</div>" +
        pill(c.status, tn) + "</div>";
    }).join("");
    var score = Math.max(0, Math.min(100, Number(rd.score) || 0));
    var ringColor = score >= 80 ? "#34d399" : score >= 60 ? "#fbbf24" : "#fb7185";
    var circ = 2 * Math.PI * 42;
    var dash = (score / 100) * circ;
    var ring = '<svg class="sym-ring" viewBox="0 0 100 100" aria-hidden="true"><circle cx="50" cy="50" r="42" fill="none" stroke="rgba(255,255,255,.08)" stroke-width="8"/>' +
      '<circle cx="50" cy="50" r="42" fill="none" stroke="' + ringColor + '" stroke-width="8" stroke-linecap="round" stroke-dasharray="' + dash.toFixed(2) + " " + circ.toFixed(2) + '" transform="rotate(-90 50 50)"/>' +
      '<text x="50" y="46" text-anchor="middle" fill="#f8fafc" font-size="20" font-weight="700">' + esc(fmtNum(rd.score)) + '</text>' +
      '<text x="50" y="62" text-anchor="middle" fill="#93a0b4" font-size="8">' + esc(rd.label || "") + "</text></svg>";
    var rHist = regHist("ready", {
      title: "Recovery / Readiness",
      subtitle: (rd.inputsPresent != null ? rd.inputsPresent + " / " + rd.inputsTotal + " inputs" : ""),
      unit: "score",
      status: tone(rd.label) === "ok" ? "ok" : "watch",
      points: rd.history,
      optLabel: rd.explain && rd.explain.optimalForYou
    });
    html += cardShell("sym-ready-card",
      '<div class="sym-kpi-top"><div><div class="sym-kicker">Recovery</div><h3>Readiness estimate</h3></div><div class="sym-badges">' +
        pill("Estimate — not medical advice", "info") + pill(rd.label || "", tone(rd.label)) + "</div></div>" +
      (rd.disclaimer ? '<p class="sym-muted">' + esc(rd.disclaimer) + "</p>" : "") +
      '<div class="sym-split sym-ready-grid">' + ring + '<div class="sym-comp">' + comps + "</div></div>" +
      '<div class="sym-spark-lg">' + sparkBtn(rHist, buildSparkSvg(rd.history, null, tone(rd.label)), "Open readiness history") + "</div>" +
      '<p class="sym-fine">Daily history · ' + esc(String((rd.history || []).length)) + " points</p>" +
      renderExplain(packExplain(rd.explain))
    );

    html += '<div class="sym-sec"><h3>What to Focus On Now</h3><p class="sym-muted">Ranked from the latest sync</p></div>';
    arr(e.focusNow).slice().sort(function (a, b) { return (a.rank || 0) - (b.rank || 0); }).forEach(function (f) {
      var id = regHist("focus-" + f.id, { title: f.title, subtitle: f.currentValue || "", points: f.history, status: f.severity, optLabel: f.optimalForYou });
      var actions = arr(f.actions).map(function (a) { return "<li>" + esc(a) + "</li>"; }).join("");
      var single = cleanPoints(f.history).length < 2;
      html += cardShell("sym-focus",
        '<div class="sym-kpi-top"><div class="sym-klabel">' + esc((f.rank ? "#" + f.rank + " · " : "") + (f.domain || "")) + "</div><div class=\"sym-badges\">" +
          pill(sevLabel(f.severity), sevClass(f.severity)) + (f.doctorReview ? pill("Doctor Review", "doc") : "") + "</div></div>" +
        "<h3>" + esc(f.title) + "</h3>" +
        (f.currentValue ? '<p class="sym-muted">Now: ' + esc(f.currentValue) + "</p>" : "") +
        (f.whyItMatters ? "<p>" + esc(f.whyItMatters) + "</p>" : "") +
        (actions ? '<ul class="sym-list">' + actions + "</ul>" : "") +
        (f.nextCheck ? '<p class="sym-fine">Next check: ' + esc(f.nextCheck) + "</p>" : "") +
        sparkBtn(id, buildSparkSvg(f.history, null, f.severity), "Open focus history") +
        (single ? '<p class="sym-fine">1 measurement — retest adds trend</p>' : "") +
        renderExplain(packExplain(f.explain, { doctorNote: f.doctorNote, optimalForYou: f.optimalForYou, nextCheck: f.nextCheck }))
      );
    });

    var hub = e.skinLungHub || {};
    var leverPts = arr(hub.skinLevers).concat(arr(hub.lungLevers)).map(function (lv) {
      var map = { prio: 1, watch: 2, ok: 3, pending: 0 };
      return { d: lv.title, v: map[lv.status] != null ? map[lv.status] : 1 };
    });
    var hubId = regHist("hub", {
      title: "Skin & lung lever snapshot",
      subtitle: "Status snapshot — priority 1, watch 2, steady 3. Not a time trend.",
      points: leverPts,
      status: "info",
      note: "History appears when lever scores are logged across syncs."
    });
    function leverList(list, group) {
      return arr(list).map(function (lv, i) {
        var code = { prio: 1, watch: 2, ok: 3, pending: 0 };
        var v = code[lv.status] != null ? code[lv.status] : 1;
        return '<div class="sym-item"><div class="sym-item-top"><b>' + esc(lv.title) + '</b><span class="sym-badges">' +
          pill(lv.status, tone(lv.status)) + (lv.doctorReview ? pill("Doctor Review", "doc") : "") + "</span></div>" +
          '<p class="sym-muted">' + esc(lv.detail || "") + "</p>" +
          rowSpark("lever-" + group + "-" + i, lv.title, [{ d: "Status (1 priority · 2 watch · 3 steady)", v: v }], tone(lv.status), "Steady (3) — no open priority on this lever", "") +
          rowExplain({
            what: lv.title + " — a " + group + " recovery lever.",
            how: lv.detail || "",
            read: "Status now: " + (lv.status || "unknown") + ". Priority means act first, watch means monitor, steady means keep the routine.",
            optimalForYou: "Steady: this lever no longer needs priority attention.",
            improve: lv.detail || "",
            nextCheck: "Re-checked on every sync and at the next lab retest.",
            doctorNote: lv.doctorReview ? "Doctor review recommended for this lever." : ""
          }) + "</div>";
      }).join("");
    }
    html += '<div class="sym-sec"><h3>Skin Regeneration &amp; Lung Recovery Hub</h3></div>';
    html += cardShell("sym-hub",
      '<div class="sym-split two"><div><div class="sym-kicker">Skin</div>' + leverList(hub.skinLevers, "skin") + '</div><div><div class="sym-kicker">Lungs</div>' + leverList(hub.lungLevers, "lung") + "</div></div>" +
      sparkBtn(hubId, buildSparkSvg(leverPts, null, "info"), "Open lever snapshot") +
      '<p class="sym-fine">Status snapshot, not a multi-day trend.</p>' +
      renderExplain(packExplain(hub.explain))
    );

    html += renderProfile();
    html += renderCompletedTasks();
    return html;
  }

  function renderProfile() {
    var p = enr().profile || {};
    var zones = arr(p.hrZones);
    var zonePts = zones.map(function (z, i) {
      var m = String(z.bpm || "").match(/(-?\d+(?:\.\d+)?)/);
      return { d: z.zone || ("Z" + (i + 1)), v: m ? Number(m[1]) : i + 1 };
    });
    var stridePts = [];
    if (num(p.strideEstCm) != null) stridePts.push({ d: "Estimated", v: p.strideEstCm });
    if (num(p.observedStrideCm) != null) stridePts.push({ d: "Observed", v: p.observedStrideCm });
    var pts = stridePts.length ? stridePts : zonePts;
    var id = regHist("profile", {
      title: stridePts.length ? "Stride estimate vs observed" : "Heart-rate zone anchors",
      subtitle: "Personal profile reference",
      unit: stridePts.length ? "cm" : "bpm",
      points: pts,
      status: "info",
      optLabel: p.explain && p.explain.optimalForYou
    });
    var vo = p.vo2Norms37M || {};
    var bmi = p.bmiWeightRef205cm || {};
    var stats = [
      ["Age", p.ageYears != null ? String(p.ageYears) : "—"],
      ["Height", p.heightCm != null ? p.heightCm + " cm" : "—"],
      ["Sex", p.sex || "—"],
      ["Max HR (Tanaka)", p.maxHrTanaka != null ? String(p.maxHrTanaka) : "—"],
      ["Max HR (traditional)", p.maxHrTraditional != null ? String(p.maxHrTraditional) : "—"],
      ["Estimated stride", p.strideEstCm != null ? p.strideEstCm + " cm" : "—"],
      ["Observed stride", p.observedStrideCm != null ? p.observedStrideCm + " cm" : "—"],
      ["Per 10k steps", p.kmPer10kStepsEst != null ? p.kmPer10kStepsEst + " km" : "—"]
    ].map(function (s) { return '<div class="sym-stat"><span>' + esc(s[0]) + "</span><b>" + esc(s[1]) + "</b></div>"; }).join("");
    var zoneHtml = zones.map(function (z) {
      return '<div class="sym-zone"><b>' + esc(z.zone) + "</b><span>" + esc(z.pct) + " · " + esc(z.bpm) + '</span><div class="use">' + esc(z.use || "") + "</div></div>";
    }).join("");
    var voKeys = ["poor", "fair", "good", "excellent", "superior"];
    var voHtml = voKeys.filter(function (k) { return vo[k] != null; }).map(function (k) {
      return '<div class="sym-stat"><span>' + esc(k) + "</span><b>" + esc(vo[k]) + (vo.unit ? " " + esc(vo.unit) : "") + "</b></div>";
    }).join("");
    var weightLine = p.weightKg == null
      ? '<div class="sym-note">' + esc(p.weightNote || "Weight is not logged.") + "</div>"
      : '<div class="sym-stat"><span>Weight</span><b>' + esc(p.weightKg) + " kg</b></div>";
    return '<div class="sym-sec"><h3>Personal Profile Norms</h3></div>' + cardShell("sym-profile",
      '<div class="sym-stats">' + stats + "</div>" + weightLine +
      (p.sexEvidence ? '<p class="sym-fine">' + esc(p.sexEvidence) + "</p>" : "") +
      (zoneHtml ? '<h3 style="margin-top:12px">Heart-rate zones</h3>' + zoneHtml : "") +
      (voHtml ? '<h3 style="margin-top:12px">VO₂ Max norms</h3><div class="sym-stats">' + voHtml + "</div>" : "") +
      (vo.optimalForYou ? '<p class="sym-muted">' + esc(vo.optimalForYou) + "</p>" : "") +
      '<h3 style="margin-top:12px">BMI reference</h3>' +
      (bmi.standardRangeKg ? "<p>Standard: " + esc(bmi.standardRangeKg) + "</p>" : "") +
      (bmi.athleticTallRangeKg ? "<p>Athletic frame: " + esc(bmi.athleticTallRangeKg) + "</p>" : "") +
      (bmi.note ? '<p class="sym-muted">' + esc(bmi.note) + "</p>" : "") +
      (p.observedStrideNote ? '<p class="sym-fine">' + esc(p.observedStrideNote) + "</p>" : "") +
      (p.observedBasalNote ? '<p class="sym-fine">' + esc(p.observedBasalNote) + (p.observedBasalAvgKcal != null ? " · avg " + esc(fmtNum(p.observedBasalAvgKcal)) + " kcal" : "") + "</p>" : "") +
      (p.energyContext ? '<p class="sym-muted">' + esc(p.energyContext) + "</p>" : "") +
      sparkBtn(id, buildSparkSvg(pts, null, "info"), "Open profile reference chart") +
      renderExplain(packExplain(p.explain))
    );
  }

  /* ---------- Live day view (always Asia/Nicosia) ---------- */
  var ldTimer = null;
  var ldFormatter = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Nicosia", year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23"
  });
  function ldParts(ms) {
    var out = {};
    ldFormatter.formatToParts(new Date(ms)).forEach(function (p) { out[p.type] = p.value; });
    return out;
  }
  function ldDate(ms) { var p = ldParts(ms); return p.year + "-" + p.month + "-" + p.day; }
  function ldClock(ms) { var p = ldParts(ms); return p.hour + ":" + p.minute; }
  function ldMinute(ms) { var p = ldParts(ms); return +p.hour * 60 + +p.minute + +p.second / 60; }
  function ldMidnight(date) {
    var guess = Date.parse(date + "T00:00:00Z"), result = guess;
    for (var i = 0; i < 3; i++) {
      var p = ldParts(result);
      result += guess - Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute, +p.second);
    }
    return result;
  }
  function ldParseTime(t) {
    var m = /^(\d{1,2}):(\d{2})$/.exec(String(t || ""));
    if (!m) return NaN;
    var n = +m[1] * 60 + +m[2];
    return n >= 0 && n <= 1440 && +m[2] < 60 ? n : NaN;
  }
  function ldHour(m) {
    var h = Math.floor(m / 60), mm = m % 60;
    return pad2(h) + ":" + pad2(mm);
  }
  function ldTimerText(ms) {
    var s = Math.max(0, Math.floor(ms / 1000));
    return pad2(Math.floor(s / 3600)) + ":" + pad2(Math.floor(s % 3600 / 60)) + ":" + pad2(s % 60);
  }
  function ldDuration(ms) {
    if (!Number.isFinite(ms)) return "—";
    ms = Math.max(0, ms);
    if (ms > 0 && ms < 60000) return "< 1 Min.";
    var m = Math.floor(ms / 60000);
    if (m >= 60) return Math.floor(m / 60) + " Std." + (m % 60 ? " " + (m % 60) + " Min." : "");
    return m + " Min.";
  }
  function ldZone(ms) {
    try {
      var p = new Intl.DateTimeFormat("en-US", { timeZone: "Asia/Nicosia", timeZoneName: "short" })
        .formatToParts(new Date(ms)).find(function (x) { return x.type === "timeZoneName"; });
      if (p && /^E(E?S?T|EST|ST)$/.test(p.value)) return p.value;
    } catch (e) {}
    return "EET";
  }
  function ldView(now) {
    if (!data || !data.liveDay) return null;
    var d = data.liveDay, today = ldDate(now);
    if (d.date && d.date < today) return { date: today, active: d.active || null, done: [], planned: [] };
    return { date: d.date || today, active: d.active || null, done: arr(d.done), planned: arr(d.planned) };
  }
  function ldBounds(date) {
    var start = ldMidnight(date);
    var next = new Date(Date.parse(date + "T12:00:00Z") + 86400000).toISOString().slice(0, 10);
    return { start: start, end: ldMidnight(next) };
  }
  function ldInterval(a, b, bounds) {
    a = Date.parse(a); b = typeof b === "number" ? b : Date.parse(b);
    if (!Number.isFinite(a) || !Number.isFinite(b) || b < bounds.start || a >= bounds.end) return null;
    var s = Math.max(a, bounds.start), e = Math.min(Math.max(a, b), bounds.end);
    return {
      start: ldMinute(s),
      end: e >= bounds.end ? 1440 : ldMinute(e),
      ms: Math.max(0, e - s),
      absStart: s,
      absEnd: e
    };
  }
  function ldTimeLabel(iso, date) {
    var ms = Date.parse(iso);
    if (!Number.isFinite(ms)) return "—";
    var d = ldDate(ms);
    return (d !== date ? d.slice(8, 10) + "." + d.slice(5, 7) + ". " : "") + ldClock(ms);
  }

  function ldLanes(items) {
    var ends = [], out = [];
    items.slice().sort(function (a, b) { return a.start - b.start || a.end - b.end; }).forEach(function (it) {
      var lane = 0;
      while (lane < ends.length && ends[lane] > it.start) lane++;
      ends[lane] = Math.max(it.end, it.start + 0.01);
      out.push({ item: it, lane: lane });
    });
    return { items: out, count: Math.max(1, ends.length) };
  }

  function ldChart(from, to, planned, actual, date, now, cls) {
    var span = to - from;
    function pos(m) { return Math.max(0, Math.min(100, (m - from) / span * 100)); }
    function track(items, kind) {
      var visible = items.filter(function (it) {
        return kind === "planned" ? it.end > from && it.start < to :
          (it.end > from && it.start < to) || (it.kind === "active" && it.start >= from && it.start < to) ||
          (it.start === it.end && it.start >= from && it.start < to);
      });
      var lanes = ldLanes(visible);
      var blocks = lanes.items.map(function (entry) {
        var it = entry.item, t = it.task;
        var left = pos(it.start), width = Math.max(0, pos(it.end) - left);
        var range = it.range || "";
        var label = t.title + " · " + range + (t.category ? " · " + t.category : "");
        return '<div class="ld-block ld-' + it.kind + '" title="' + esc(label) + '" aria-label="' + esc(label) + '"' +
          (it.kind === "active" ? ' data-ld-active-block="1"' : "") +
          ' style="left:' + left.toFixed(4) + '%;width:' + width.toFixed(4) + '%;top:' + (5 + entry.lane * 34) + 'px">' +
          '<span>' + esc(t.title) + '</span></div>';
      }).join("");
      return '<div class="ld-line"><div class="ld-rowlabel">' + (kind === "planned" ? "Geplant" : "Erfasst") +
        '</div><div class="ld-track" style="height:' + (10 + lanes.count * 34 - 4) + 'px">' + blocks + '</div></div>';
    }
    var ticks = "";
    var step = 120;
    for (var m = from; m <= to; m += step) {
      var edge = m === from ? " ld-tick-first" : m === to ? " ld-tick-last" : "";
      ticks += '<span class="ld-tick' + edge + '" style="left:' + pos(m).toFixed(4) + '%">' + ldHour(m) + '</span>';
    }
    var nowMin = ldMinute(now);
    var showNow = ldDate(now) === date && nowMin >= from && nowMin < to;
    return '<div class="ld-chart ' + cls + '" data-ld-chart="1" data-from="' + from + '" data-to="' + to + '">' +
      '<div class="ld-line ld-nowline"><div class="ld-rowlabel"></div><div class="ld-nowspace"></div></div>' +
      '<div class="ld-line"><div class="ld-rowlabel"></div><div class="ld-axis">' + ticks + '</div></div>' +
      track(planned, "planned") + track(actual, "actual") +
      '<div class="ld-now-overlay"><div class="ld-now" data-ld-now="1"' + (showNow ? "" : " hidden") +
      ' style="left:' + pos(nowMin).toFixed(4) + '%"><span>Jetzt</span></div></div></div>';
  }

  var LD_FRESH_MS = 4 * 60 * 60 * 1000;

  function ldDotDate(day) {
    day = String(day || "");
    return day.length >= 10 ? day.slice(8, 10) + "." + day.slice(5, 7) + "." : day;
  }
  function ldCountdown(ms) {
    var s = Math.max(0, Math.floor(ms / 1000));
    var h = Math.floor(s / 3600);
    var m = Math.floor((s % 3600) / 60);
    var sec = s % 60;
    if (h > 0) return h + " Std. " + m + " Min. " + sec + " s";
    return m + " Min. " + sec + " s";
  }
  function ldCollectPlanned(day) {
    var planned = [];
    arr(day && day.planned).forEach(function (t) {
      if (!t || !t.title) return;
      var s = ldParseTime(t.start), e = ldParseTime(t.end);
      if (!Number.isFinite(s) || !Number.isFinite(e) || e <= s) return;
      planned.push({ task: t, start: s, end: e, kind: "planned", range: t.start + "–" + t.end });
    });
    planned.sort(function (a, b) { return a.start - b.start || a.end - b.end || String(a.task.title).localeCompare(String(b.task.title)); });
    return planned;
  }
  function ldActiveInfo(active, now, today) {
    if (!active || !active.title) return null;
    var started = Date.parse(active.startedIso);
    if (!Number.isFinite(started)) return null;
    var elapsed = now - started;
    var startDay = ldDate(started);
    var stale = elapsed < 0 || elapsed >= LD_FRESH_MS || startDay !== today;
    return { task: active, started: started, elapsed: Math.max(0, elapsed), startDay: startDay, stale: stale, fresh: !stale };
  }
  function ldPlanModel(nowMin, planned) {
    var current = null, currentIndex = -1, next = null, nextIndex = -1, lastEnd = 0;
    for (var i = 0; i < planned.length; i++) {
      var it = planned[i];
      if (it.end > lastEnd) lastEnd = it.end;
      if (nowMin >= it.start && nowMin < it.end) {
        if (!current || it.start > current.start || (it.start === current.start && it.end < current.end)) {
          current = it;
          currentIndex = i;
        }
      }
    }
    for (var j = 0; j < planned.length; j++) {
      if (planned[j].start > nowMin && (!next || planned[j].start < next.start)) {
        next = planned[j];
        nextIndex = j;
      }
    }
    var mode = !planned.length ? "empty" : current ? "current" : (nowMin >= lastEnd ? "done" : "gap");
    return { nowMin: nowMin, current: current, currentIndex: currentIndex, next: next, nextIndex: nextIndex, lastEnd: lastEnd, mode: mode };
  }
  function ldSignature(day, model, info, planned) {
    var planKey = planned.map(function (it) { return it.start + "-" + it.end + "-" + it.task.title; }).join("~");
    return [
      day.date, model.mode, model.currentIndex, model.nextIndex,
      info ? (info.fresh ? "f" : "s") : "n",
      info ? info.startDay + "/" + info.task.title : "",
      (day.done || []).length, planKey
    ].join("|");
  }
  function ldItem(t, range, durationHtml, kind, extra) {
    extra = extra || {};
    var badge = extra.badge ? '<span class="ld-now-badge">' + esc(extra.badge) + "</span>" : "";
    return '<li class="ld-item ld-item-' + kind + (extra.cls ? " " + extra.cls : "") + '"' + (extra.attr || "") + '><div class="ld-item-main"><div class="ld-item-title">' +
      (kind === "done" ? '<span class="ld-check" aria-hidden="true">✓ </span>' : "") + esc(t.title) + badge +
      '</div><div class="ld-item-meta">' + esc(range) +
      (t.category ? (range ? " · " : "") + esc(t.category) : "") +
      '</div></div><div class="ld-item-duration">' + durationHtml + '</div></li>';
  }
  function ldHeroHtml(model, info, date) {
    var kicker = "Jetzt", title = "Für heute ist nichts geplant.", meta = "", nextLine = "", bar = "", count = "", countLabel = "Verbleibende Zeit";
    if (model.mode === "current" && model.current) {
      var it = model.current;
      var pct = (model.nowMin - it.start) / (it.end - it.start) * 100;
      pct = Math.max(0, Math.min(100, pct));
      kicker = "Jetzt aktiv";
      title = it.task.title;
      meta = it.range + (it.task.category ? " · " + it.task.category : "") + " · Ende " + ldHour(it.end);
      count = ldCountdown((it.end - model.nowMin) * 60000) + " übrig";
      bar = '<div class="ld-plan-track" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="' + Math.round(pct) + '" aria-label="Fortschritt im Zeitfenster"><span data-ld-bar="1" style="width:' + pct.toFixed(2) + '%"></span></div>';
      if (model.next) nextLine = '<div class="ld-item-meta" data-ld-next="1">als Nächstes: ' + esc(model.next.task.title) + " um " + ldHour(model.next.start) + "</div>";
    } else if (model.mode === "gap" && model.next) {
      kicker = "Frei";
      title = "Frei bis " + ldHour(model.next.start) + " – danach: " + model.next.task.title;
      meta = model.next.task.category || "";
      count = ldCountdown((model.next.start - model.nowMin) * 60000) + " übrig";
      countLabel = "Zeit bis zur nächsten Aufgabe";
    } else if (model.mode === "done") {
      kicker = "Heute";
      title = "Tagesplan beendet";
      meta = "Keine weitere geplante Aufgabe heute.";
    }
    var track = "";
    if (info && info.fresh) {
      track = '<div class="ld-track-ref">Erfasst: ' + esc(info.task.title) + " · seit " + esc(ldTimeLabel(info.task.startedIso, date)) + ' · <span data-ld-timer="1">' + ldTimerText(info.elapsed) + "</span></div>";
    }
    var stale = "";
    if (info && info.stale) {
      stale = '<p class="ld-stale-note">' + esc(info.task.title) + " · offen seit " + ldDotDate(info.startDay) + " – vergessen zu beenden?</p>";
    }
    var timer = count
      ? '<div class="ld-hero-timer" role="timer" aria-label="' + esc(countLabel) + '" data-ld-count="1">' + esc(count) + "</div>"
      : '<div class="ld-hero-timer" data-ld-count="1" hidden></div>';
    return '<div class="ld-hero ld-hero-' + model.mode + '" data-ld-hero="1" data-ld-mode="' + model.mode + '">' +
      '<div class="ld-hero-main"><div class="ld-hero-kicker"><span class="ld-dot" aria-hidden="true"></span>' + esc(kicker) + "</div>" +
      '<div class="ld-hero-title" data-ld-plan-title="1">' + esc(title) + "</div>" +
      (meta ? '<div class="ld-item-meta" data-ld-plan-meta="1">' + esc(meta) + "</div>" : "") +
      bar + nextLine + track + "</div>" + timer + "</div>" + stale;
  }
  function ldDayExplain() {
    var rows = [
      ["Was das ist", "Der Live-Zähler der Tagesansicht. Er zeigt die geplante Aufgabe, in deren Zeitfenster die Uhr (Asia/Nicosia) gerade liegt, zusammen mit Restzeit, Fortschritt, Endzeit und der nächsten Aufgabe."],
      ["Wie es funktioniert", "Der Browser zählt jede Sekunde mit seiner Uhr. Dafür wird nichts nachgeladen. Liegt die Zeit in einem geplanten Fenster, ist diese Aufgabe „Jetzt“. Zwischen den Fenstern steht „Frei bis …“. Nach der letzten Aufgabe steht „Tagesplan beendet“. Eine erfasste Aufgabe wird nur zusätzlich gezeigt, wenn sie heute begonnen hat und jünger als vier Stunden ist. Ältere offene Aufgaben bleiben gespeichert und erscheinen klein als Hinweis, ohne Tageszeit oder Zeitstrahl zu dominieren."],
      ["So liest du es", "Die große Zahl ist die verbleibende Zeit. Der Balken läuft vom Beginn bis zum Ende des Fensters. Vergangene Einträge in Geplant sind abgeblendet, der aktuelle trägt „Jetzt“. Die Spalten scrollen mit der Seite. „Offen seit …“ heißt: eine erfasste Aufgabe wurde nicht beendet. Die gespeicherten Daten bleiben unverändert."]
    ];
    return '<details class="sym-exp ld-exp"><summary>Erklärung <span class="chev" aria-hidden="true">▾</span></summary><div class="sym-exp-grid">' +
      rows.map(function (r) { return '<div><span class="sym-k">' + r[0] + "</span><p>" + esc(r[1]) + "</p></div>"; }).join("") +
      "</div></details>";
  }

  function renderLiveDay() {
    var now = Date.now(), day = ldView(now);
    if (!day) return "";
    var date = day.date, bounds = ldBounds(date);
    var planned = ldCollectPlanned(day);
    var model = ldPlanModel(ldMinute(now), planned);
    var info = ldActiveInfo(day.active, now, date);
    var actual = [], planList = [], doneList = [];

    planned.forEach(function (it, i) {
      var state = it.end <= model.nowMin ? "past" : (i === model.currentIndex ? "now" : "upcoming");
      planList.push(ldItem(it.task, it.range, ldDuration((it.end - it.start) * 60000), "planned", {
        cls: "ld-item-" + state,
        badge: state === "now" ? "Jetzt" : "",
        attr: ' data-ld-plan-index="' + i + '" data-ld-state="' + state + '"' + (state === "now" ? ' aria-current="true"' : "")
      }));
    });

    day.done.forEach(function (t) {
      if (!t || !t.title) return;
      var it = ldInterval(t.startedIso, t.endedIso, bounds);
      var range = ldTimeLabel(t.startedIso, date) + "–" + ldTimeLabel(t.endedIso, date);
      var ms = it ? it.ms : Math.max(0, Number(t.minutes) || 0) * 60000;
      if (it) {
        it.task = t; it.kind = "done"; it.range = range;
        actual.push(it);
      }
      doneList.push(ldItem(t, range, ldDuration(ms), "done"));
    });

    var trackedTitles = {};
    day.done.forEach(function (t) { if (t && t.title) trackedTitles[String(t.title).trim().toLowerCase()] = true; });
    arr(data.completedTasks).forEach(function (t) {
      if (!t || !t.title) return;
      var d = String(t.date || t.completedAt || "").slice(0, 10);
      if (d === date && !trackedTitles[String(t.title).trim().toLowerCase()])
        doneList.push(ldItem(t, "Ohne Zeiterfassung", "—", "done"));
    });

    var activeList = '<p class="ld-empty">Keine aktive Aufgabe.</p>';
    if (info && info.fresh) {
      var range = "seit " + ldTimeLabel(info.task.startedIso, date);
      var it = ldInterval(info.task.startedIso, Math.max(now, info.started), bounds);
      if (it) {
        it.task = info.task; it.kind = "active"; it.range = range;
        actual.push(it);
      }
      activeList = '<ul class="ld-list">' + ldItem(info.task, range, '<span data-ld-timer="1">' + ldTimerText(info.elapsed) + "</span>", "active") + "</ul>";
    } else if (info && info.stale) {
      activeList = '<ul class="ld-list"><li class="ld-item ld-item-stale"><div class="ld-item-main"><div class="ld-item-title">' + esc(info.task.title) +
        '</div><div class="ld-item-meta">offen seit ' + ldDotDate(info.startDay) + ' – vergessen zu beenden?</div></div></li></ul>';
    }

    var total = ldTotal(day, now);
    var from = 360;
    planned.concat(actual).forEach(function (it) { if (it.start < from) from = 0; });
    if (ldDate(now) === date && ldMinute(now) < from) from = 0;

    var desktop = ldChart(from, 1440, planned, actual, date, now, "ld-desktop");
    var mobile = "";
    for (var m = from; m < 1440; m += 360) mobile += ldChart(m, m + 360, planned, actual, date, now, "ld-mobile");

    var dateLabel = date;
    try {
      dateLabel = new Intl.DateTimeFormat("de-DE", { weekday: "long", day: "numeric", month: "long", timeZone: "UTC" })
        .format(new Date(date + "T12:00:00Z"));
    } catch (e) {}

    return '<article class="sym-card ld-card" id="wh-live-day" lang="de" data-ld-date="' + esc(date) + '" data-ld-sig="' + esc(ldSignature(day, model, info, planned)) + '" aria-labelledby="ld-heading">' +
      '<div class="ld-head"><div><div class="sym-kicker">Tagesansicht · ' + esc(ldZone(now)) + '</div><h3 id="ld-heading">Heute</h3>' +
      '<div class="ld-item-meta">' + esc(dateLabel) + '</div></div>' +
      '<div class="ld-total"><div class="ld-item-meta">Tagesgesamt</div><strong data-ld-total="1">' + ldTimerText(total) + '</strong></div></div>' +
      ldHeroHtml(model, info, date) +
      ldDayExplain() +
      '<div class="ld-legend"><span><i class="ld-key ld-planned"></i>Geplant</span><span><i class="ld-key ld-done"></i>Erledigt</span><span><i class="ld-key ld-active"></i>Aktiv</span></div>' +
      '<div class="ld-timelines" role="group" aria-label="Tagesverlauf von ' + ldHour(from) + ' bis 24:00 Uhr">' + desktop + mobile + '</div>' +
      '<div class="ld-lists">' +
        '<section class="ld-section ld-section-active"><h4>Aktiv</h4>' + activeList + '</section>' +
        '<section class="ld-section"><h4>Geplant <span>' + planList.length + '</span></h4>' +
          (planList.length ? '<ul class="ld-list" aria-label="Geplante Aufgaben">' + planList.join("") + '</ul>' : '<p class="ld-empty">Für heute ist nichts geplant.</p>') + '</section>' +
        '<section class="ld-section"><h4>Erledigt <span>' + doneList.length + '</span></h4>' +
          (doneList.length ? '<ul class="ld-list" aria-label="Erledigte Aufgaben">' + doneList.join("") + '</ul>' : '<p class="ld-empty">Heute noch nichts erledigt.</p>') + '</section>' +
      '</div><div class="ld-total-foot"><span>Erfasste Zeit heute</span><strong data-ld-total="1">' + ldTimerText(total) + '</strong></div></article>';
  }

  function ldTotal(day, now) {
    var bounds = ldBounds(day.date), total = 0;
    day.done.forEach(function (t) {
      if (!t || !t.title) return;
      var it = ldInterval(t.startedIso, t.endedIso, bounds);
      total += it ? it.ms : Math.max(0, Number(t.minutes) || 0) * 60000;
    });
    var info = ldActiveInfo(day.active, now, day.date);
    if (info && info.fresh) {
      var tracked = ldInterval(day.active.startedIso, Math.max(now, info.started), bounds);
      if (tracked) total += tracked.ms;
    }
    return total;
  }

  function stopLiveDayTimer() {
    if (ldTimer) { clearInterval(ldTimer); ldTimer = null; }
  }
  function ldSaveScroll(root) {
    var saved = {};
    if (!root) return saved;
    root.querySelectorAll("[data-ld-scroll]").forEach(function (el) { saved[el.getAttribute("data-ld-scroll")] = el.scrollTop; });
    return saved;
  }
  function ldRestoreScroll(root, saved) {
    if (!root || !saved) return;
    root.querySelectorAll("[data-ld-scroll]").forEach(function (el) {
      var k = el.getAttribute("data-ld-scroll");
      if (saved[k] != null) el.scrollTop = saved[k];
    });
  }
  function ldReplaceCard(card) {
    var root = document.getElementById("wwd-health-root");
    var open = !!(card && card.querySelector(".ld-exp[open]"));
    var sx = window.scrollX || 0, sy = window.scrollY || 0;
    var ox = root ? root.scrollTop : 0;
    card.outerHTML = renderLiveDay();
    if (root) root.scrollTop = ox;
    if ((window.scrollX || 0) !== sx || (window.scrollY || 0) !== sy) window.scrollTo(sx, sy);
    var next = document.getElementById("wh-live-day");
    if (open && next) {
      var details = next.querySelector(".ld-exp");
      if (details) details.open = true;
    }
    return next;
  }
  function ldPatchCounts(card, model, info, day, now) {
    var countEl = card.querySelector("[data-ld-count]");
    if (countEl && model.mode === "current" && model.current) {
      var text = ldCountdown((model.current.end - model.nowMin) * 60000) + " übrig";
      if (countEl.textContent !== text) countEl.textContent = text;
      var pct = (model.nowMin - model.current.start) / (model.current.end - model.current.start) * 100;
      pct = Math.max(0, Math.min(100, pct));
      var bar = card.querySelector("[data-ld-bar]");
      if (bar) bar.style.width = pct.toFixed(2) + "%";
      var wrap = card.querySelector(".ld-plan-track");
      if (wrap) wrap.setAttribute("aria-valuenow", String(Math.round(pct)));
    } else if (countEl && model.mode === "gap" && model.next) {
      var gapText = ldCountdown((model.next.start - model.nowMin) * 60000) + " übrig";
      if (countEl.textContent !== gapText) countEl.textContent = gapText;
    }
    if (info && info.fresh) {
      var timer = ldTimerText(info.elapsed);
      card.querySelectorAll("[data-ld-timer]").forEach(function (el) {
        if (el.textContent !== timer) el.textContent = timer;
      });
    }
    var totalText = ldTimerText(ldTotal(day, now));
    card.querySelectorAll("[data-ld-total]").forEach(function (el) {
      if (el.textContent !== totalText) el.textContent = totalText;
    });
  }
  function tickLiveDay() {
    var root = document.getElementById("wwd-health-root");
    var card = document.getElementById("wh-live-day");
    if (!root || !card || !data || !data.liveDay) { stopLiveDayTimer(); return; }
    if (root.hidden) return;
    var now = Date.now(), day = ldView(now);
    if (!day) return;
    var planned = ldCollectPlanned(day);
    var model = ldPlanModel(ldMinute(now), planned);
    var info = ldActiveInfo(day.active, now, day.date);
    if (card.getAttribute("data-ld-sig") !== ldSignature(day, model, info, planned)) {
      ldReplaceCard(card);
      return;
    }
    ldPatchCounts(card, model, info, day, now);
    var nowMin = model.nowMin;
    var rebuilt = false;
    card.querySelectorAll("[data-ld-chart]").forEach(function (chart) {
      if (rebuilt) return;
      var from = +chart.getAttribute("data-from"), to = +chart.getAttribute("data-to");
      function pos(m) { return Math.max(0, Math.min(100, (m - from) / (to - from) * 100)); }
      var marker = chart.querySelector("[data-ld-now]");
      if (marker) {
        marker.hidden = !(ldDate(now) === day.date && nowMin >= from && nowMin < to);
        var p = pos(nowMin);
        marker.style.left = p.toFixed(4) + "%";
        marker.classList.toggle("ld-now-left", p < 8);
        marker.classList.toggle("ld-now-right", p > 92);
      }
      if (!(info && info.fresh)) return;
      var block = chart.querySelector("[data-ld-active-block]");
      var bounds = ldBounds(day.date);
      var it = ldInterval(info.task.startedIso, Math.max(now, info.started), bounds);
      if (it && it.end > from && it.start < to) {
        if (!block) {
          rebuilt = true;
          ldReplaceCard(card);
          return;
        }
        var left = pos(it.start);
        block.style.left = left.toFixed(4) + "%";
        block.style.width = Math.max(0, pos(it.end) - left).toFixed(4) + "%";
      }
    });
  }
  function startLiveDayTimer() {
    stopLiveDayTimer();
    if (!data || !data.liveDay || !document.getElementById("wh-live-day")) return;
    tickLiveDay();
    ldTimer = setInterval(tickLiveDay, 1000);
  }

  window.__symMountFixture = function (fixture) {
    data = {
      meta: {
        title: "Symbiosis",
        subtitle: "Vorschau",
        timezone: "Asia/Nicosia",
        generatedAt: new Date().toISOString(),
        snapshotIso: new Date().toISOString()
      },
      enrichment: {},
      liveDay: (fixture && fixture.liveDay) || null,
      completedTasks: (fixture && fixture.completedTasks) || []
    };
    section = "overview";
    activePw = "";
    var o = overlay();
    o.hidden = false;
    document.documentElement.classList.add("wwd-health-open");
    render();
    return true;
  };
  window.__symTickLiveDay = function () { tickLiveDay(); };

  function renderCompletedTasks() {
    var all = arr(data && data.completedTasks).filter(function (t) { return t && t.title; });
    var today = todayIso();
    var byDate = {};
    all.forEach(function (t) {
      var d = String(t.date || t.completedAt || "").slice(0, 10) || "undated";
      (byDate[d] = byDate[d] || []).push(t);
    });
    var dates = Object.keys(byDate).sort().reverse();
    var todayCount = (byDate[today] || []).length;
    var pts = dates.slice().reverse().map(function (d) { return { d: d, v: byDate[d].length }; });
    var id = regHist("tasks", { title: "Completed tasks", subtitle: "Count by day", unit: "tasks", points: pts, status: "ok" });
    var body = "";
    if (!dates.length) body = '<div class="wh-muted wh-done-empty">No completed tasks logged yet.</div>';
    else {
      body = dates.map(function (d) {
        var items = byDate[d];
        var label = d === today ? "Today · " + fmtDay(d) : fmtDay(d);
        return '<div class="wh-done-group" data-done-date="' + esc(d) + '"><div class="wh-done-date"><span>' + esc(label) + '</span><span class="wh-done-count">' + items.length + "</span></div><ul class=\"wh-done-list\">" +
          items.map(function (t) {
            return '<li class="wh-done-item"><span class="wh-done-check" aria-hidden="true">✓</span><span class="wh-done-title">' + esc(t.title) + "</span>" +
              (t.category ? '<span class="wh-pill pending wh-done-cat">' + esc(t.category) + "</span>" : "") + "</li>";
          }).join("") + "</ul></div>";
      }).join("");
    }
    var ex = packExplain({
      what: "Tasks marked done in the private log that ships inside the encrypted payload.",
      how: "Each entry keeps a calendar date, a title, and an optional category.",
      read: "Today follows the " + ((data.meta && data.meta.timezone) || "local") + " calendar.",
      optimalForYou: "A short list you can actually finish. Tie the next box to one focus action.",
      improve: "Check off the next concrete step from What to Focus On Now.",
      nextCheck: "Updates on the next encrypted sync."
    });
    return '<div class="sym-sec"><h3>Completed Tasks</h3></div>' +
      '<article class="sym-card wh-done" id="wh-done-tasks"><div class="wh-done-head"><div><div class="sym-kicker">Log</div><h3>Completed Tasks</h3></div><div class="wh-done-badges">' +
        '<span class="wh-pill ok" data-done-today="' + todayCount + '">Today: ' + todayCount + "</span>" +
        '<span class="wh-pill pending">Total: ' + all.length + "</span></div></div>" + body +
        sparkBtn(id, pts.length ? buildSparkSvg(pts, null, "ok") : emptySvg("No tasks yet"), "Open task history") +
        renderExplain(ex) + "</article>";
  }

  // Heart-rate history stores several aggregate types per day. Plot one daily average.
  function dailyHeartRate(m) {
    var hist = arr(m.history);
    var mixed = hist.some(function (p) { return p && / (Avg|Min|Max|Latest|Walk)$/i.test(String(p.d || "")); });
    if (!mixed) return hist;
    var days = {};
    hist.forEach(function (p) {
      if (!p || num(p.v) == null) return;
      var match = String(p.d || "").match(/^(\d{4}-\d{2}-\d{2})(?: (Avg|Min|Max|Latest|Walk))?$/i);
      if (!match) return;
      var day = match[1], kind = (match[2] || "Avg").toLowerCase();
      if (!days[day]) days[day] = {};
      days[day][kind] = num(p.v);
    });
    return Object.keys(days).sort().filter(function (d) { return days[d].avg != null; }).map(function (d) {
      var q = { d: d, v: days[d].avg };
      if (days[d].min != null) q.min = days[d].min;
      if (days[d].max != null) q.max = days[d].max;
      return q;
    });
  }

  function metricCard(m) {
    var intra = clientIntraday(m.intraday);
    var hrParts = m.id === "hr" ? hrPartsFrom(m.history) : null;
    var history = m.id === "hr" ? dailyHeartRate(m) : m.history;
    var aggregated = false;
    if (!cleanPoints(history).length && intra.length) {
      history = aggregateFrom(intra.map(function (s) {
        return { day: ymdFromMs(s.ms), v: s.v, ms: s.ms };
      }).filter(function (s) { return validYmd(s.day); }));
      aggregated = true;
    }
    var hasExtremes = m.id === "hr" && arr(history).some(function (p) { return p && (num(p.min) != null || num(p.max) != null); });
    var pending = m.status === "pending" || m.value == null || !cleanPoints(history).length;
    var id = regHist("w-" + m.id, {
      title: m.name, subtitle: m.sub || "", unit: m.unit, status: m.status,
      optBand: m.optBand, optLabel: m.optLabel || (m.guidance && m.guidance.optimalForYou),
      points: history,
      intraday: intra,
      hrParts: hrParts,
      aggregated: aggregated,
      note: m.id === "hr" ? (hasExtremes ? "Line: daily average heart rate. Vertical bars: daily minimum to maximum." : "Line: daily average heart rate.") : "",
      empty: m.sub || "Awaiting Watch sync"
    });
    var stages = "";
    if (m.stages) {
      stages = '<div class="sym-stages">' + ["rem", "deep", "core", "awake"].map(function (k) {
        return '<div class="sym-stage"><span>' + esc(k) + "</span><b>" + esc(m.stages[k] || "—") + "</b></div>";
      }).join("") + "</div>";
    }
    var noHistory = !cleanPoints(history).length;
    var visual = pending && noHistory
      ? sparkBtn(id, '<svg class="sym-spark-svg" viewBox="0 0 220 40" aria-hidden="true"><rect x="1" y="8" width="218" height="16" rx="8" fill="none" stroke="#334155" stroke-dasharray="4 4"/><text x="110" y="20" text-anchor="middle" fill="#94a3b8" font-size="10">No readings yet</text></svg>', "Open " + m.name + " chart")
      : sparkBtn(id, buildSparkSvg(history, m.optBand, m.status), "Open " + m.name + " history");
    return cardShell("sym-metric",
      '<div class="sym-kpi-top"><div class="sym-klabel">' + esc(m.name) + "</div>" + (m.value == null ? "" : pill(m.statusLabel || m.status, tone(m.status))) + "</div>" +
      '<div class="sym-val">' + (m.value != null ? "<b>" + esc(m.value) + "</b><span>" + esc(m.unit || "") + "</span>" : '<b class="pending">' + esc(m.statusLabel || "Awaiting sync") + "</b>") + "</div>" +
      (m.sub ? '<p class="sym-sub">' + esc(m.sub) + "</p>" : "") +
      (m.optLabel ? '<p class="sym-fine">Band: ' + esc(m.optLabel) + "</p>" : "") +
      stages + visual +
      (m.id === "hr" && cleanPoints(history).length ? '<p class="sym-fine">' + (hasExtremes ? "Daily average · bars show daily min–max" : "Daily average") + "</p>" : "") +
      (m.updatedIso || m.value != null ? '<p class="sym-fine">' + ageSpan(m.updatedIso) + "</p>" : "") +
      renderExplain(packExplain(m.explain, { optLabel: m.optLabel }, m.guidance))
    );
  }

  function renderWatch() {
    var w = data.watch || {};
    var metrics = arr(w.metrics);
    var groups = [
      ["vitals", "Vitals"],
      ["sleep", "Sleep"],
      ["fitness", "Fitness"],
      ["activity", "Activity"]
    ];
    var html = '<div class="sym-banner"><div class="sym-kicker">Apple Watch</div><p>' + esc(w.syncNote || "") + "</p>" +
      '<div class="sym-fresh">' + ageSpan(data.meta && data.meta.snapshotIso) + "<span>Snapshot</span>" +
      ageSpan(data.meta && data.meta.memoryFitSyncIso) + "<span>Training log</span></div></div>";
    var used = {};
    groups.forEach(function (g) {
      var items = metrics.filter(function (m) { return m.group === g[0]; });
      items.forEach(function (m) { used[m.id] = true; });
      if (!items.length) return;
      html += '<div class="sym-sec"><h3>' + esc(g[1]) + "</h3><p class=\"sym-muted\">" + items.length + "</p></div>";
      html += '<div class="sym-grid g3">' + items.map(metricCard).join("") + "</div>";
    });
    var rest = metrics.filter(function (m) { return !used[m.id]; });
    if (rest.length) {
      html += '<div class="sym-sec"><h3>Other</h3></div><div class="sym-grid g3">' + rest.map(metricCard).join("") + "</div>";
    }
    html += renderSleepCard();
    html += renderWorkouts(w.workouts || {});
    html += renderCorrelations();
    return html;
  }

  function renderSleepCard() {
    var sa = enr().sleepAnalysis || {};
    var sleepM = arr(data.watch && data.watch.metrics).filter(function (m) { return m.id === "sleep"; })[0];
    var stages = "";
    if (sleepM && sleepM.stages) {
      stages = '<div class="sym-kicker">Latest night</div><div class="sym-stages">' +
        [["REM", "rem"], ["Deep", "deep"], ["Core", "core"], ["Awake", "awake"]].map(function (p) {
          return '<div class="sym-stage"><span>' + p[0] + "</span><b>" + esc(sleepM.stages[p[1]] || "—") + "</b></div>";
        }).join("") + "</div>";
    }
    var note = (sleepM && sleepM.stages)
      ? "Multi-night stage trends await stage-level sync."
      : (sa.stagesNote || "Multi-night stage trends await stage-level sync.");
    var band = (sa.optimalMinHours != null && sa.optimalMaxHours != null) ? [sa.optimalMinHours, sa.optimalMaxHours] : null;
    var id = regHist("sleep-arch", {
      title: "Sleep duration",
      subtitle: sa.sub || "",
      unit: "h",
      status: "watch",
      optBand: band,
      optLabel: sa.explain && sa.explain.optimalForYou,
      points: sa.history
    });
    return '<div class="sym-sec"><h3>Sleep Architecture &amp; Debt</h3></div>' + cardShell("sym-sleep",
      '<div class="sym-stats">' +
        '<div class="sym-stat"><span>Latest</span><b>' + esc(fmtNum(sa.latestHours)) + " h</b></div>" +
        '<div class="sym-stat"><span>7-day avg</span><b>' + esc(fmtNum(sa.avg7dHours)) + " h</b></div>" +
        '<div class="sym-stat"><span>Nights</span><b>' + esc(sa.recentNightCount != null ? String(sa.recentNightCount) : "—") + "</b></div>" +
        '<div class="sym-stat"><span>Debt</span><b>' + esc(fmtNum(sa.sleepDebtHours)) + " h</b></div></div>" +
      (sa.sub ? '<p class="sym-muted">' + esc(sa.sub) + "</p>" : "") +
      stages + '<div class="sym-note">' + esc(note) + "</div>" +
      (sa.stagesNote && sleepM && sleepM.stages ? '<p class="sym-fine">' + esc(sa.stagesNote) + "</p>" : "") +
      sparkBtn(id, buildSparkSvg(sa.history, band, "watch"), "Open sleep history") +
      renderExplain(packExplain(sa.explain))
    );
  }

  function renderWorkouts(wk) {
    var done = arr(wk.completed);
    var planned = arr(wk.planned);
    var pts = done.map(function (c) { return { d: c.date, v: c.durationMin }; });
    var id = regHist("workouts", {
      title: "Workouts",
      subtitle: done.length ? done.length + " recorded" : "No recorded workout yet",
      unit: "min",
      status: done.length ? "ok" : "pending",
      points: pts,
      empty: "Awaiting a recorded workout"
    });
    var ex = packExplain(wk.explain, {
      optimalForYou: "Log each session on the watch so duration, heart rate, and active energy stay attached to the day.",
      nextCheck: "Next sync after a recorded session."
    });
    return '<div class="sym-sec"><h3>Workouts</h3></div>' + cardShell("sym-workouts",
      '<p class="sym-muted">' + (done.length ? esc(String(done.length)) + " recorded" : "No recorded workout yet") + " · " + planned.length + " planned</p>" +
      done.map(function (c) {
        return '<div class="sym-item"><div class="sym-item-top"><b>' + esc(c.title) + "</b>" + pill(c.source || "Recorded", "ok") + "</div>" +
          '<p class="sym-fine">' + esc(c.date) + (c.time ? " · " + esc(c.time) : "") + " · " + esc(fmtNum(c.durationMin)) + " min" +
          (c.kcal != null ? " · " + esc(fmtNum(c.kcal)) + " kcal" : "") + (c.avgHr != null ? " · avg HR " + esc(fmtNum(c.avgHr)) : "") +
          (c.note ? " · " + esc(c.note) : "") + "</p>" +
          rowSpark("wk-done-" + esc(c.date) + "-" + esc(c.time || ""), c.title, [{ d: "Duration (min)", v: c.durationMin }, { d: "Active kcal", v: c.kcal }, { d: "Avg HR", v: c.avgHr }].filter(function (q) { return num(q.v) != null; }), "ok", "", "No workout numbers recorded") +
          rowExplain({
            what: "A recorded " + (c.title || "workout") + " session from the watch.",
            how: "Duration, active energy, and average heart rate are read from the watch workout record.",
            read: esc(fmtNum(c.durationMin)) + " min" + (c.avgHr != null ? ", average heart rate " + fmtNum(c.avgHr) + " bpm" : "") + ". Compare the average heart rate with your personal zones in Profile Norms.",
            optimalForYou: "Most easy sessions in Zone 2, with harder work on well-slept days.",
            improve: "Keep sessions regular and avoid very hard efforts within 48–72 h before bloodwork.",
            nextCheck: "Next sync after the following session."
          }) + "</div>";
      }).join("") +
      planned.map(function (c) {
        return '<div class="sym-item"><div class="sym-item-top"><b>' + esc(c.title) + "</b>" + pill(c.status || "Planned", "watch") + "</div>" +
          '<p class="sym-fine">' + esc(c.date || "") + (c.time ? " · " + esc(c.time) : "") + (c.durationMin ? " · " + esc(fmtNum(c.durationMin)) + " min" : "") + "</p>" +
          (c.note ? '<p class="sym-muted">' + esc(c.note) + "</p>" : "") +
          rowSpark("wk-plan-" + esc(c.date || "") + "-" + esc(c.title || ""), (c.title || "Planned session") + " (planned)", c.durationMin ? [{ d: "Planned duration (min)", v: c.durationMin }] : [], "watch", "", "No planned duration") +
          rowExplain({
            what: "A planned session: " + (c.title || "") + ".",
            how: "Planned sessions come from the training plan and are not counted as completed until the watch records them.",
            read: (c.durationMin ? "Planned duration " + fmtNum(c.durationMin) + " min. " : "") + (c.note || ""),
            optimalForYou: "Train hard only on well-slept days; keep technique controlled.",
            improve: c.note || "Log the session on the watch so it moves to recorded.",
            nextCheck: "After the planned date."
          }) + "</div>";
      }).join("") +
      (done.length ? sparkBtn(id, buildSparkSvg(pts, null, "ok"), "Open workout history") : sparkBtn(id, awaitBlock("Awaiting a recorded workout from the watch."), "Open workout chart")) +
      renderExplain(ex)
    );
  }

  function renderCorrelations() {
    var list = arr(enr().correlations);
    var html = '<div class="sym-sec"><h3>Correlations</h3><p class="sym-muted">Pearson r when the pair has enough days</p></div><div class="sym-grid g2">';
    list.forEach(function (c) {
      var ready = !!c.ready && Number(c.n) >= Number(c.minRequired || 5);
      var need = c.minRequired || 5;
      var base = "Building baseline (" + (c.n || 0) + "/" + need + " days)";
      var id = regHist("corr-" + c.id, {
        kind: ready ? "scatter" : "line",
        title: c.title,
        subtitle: ready ? ("r = " + (num(c.r) != null ? Number(c.r).toFixed(2) : "—") + (c.strength ? " · " + c.strength : "")) : base,
        points: ready ? c.points : [],
        xLabel: c.xLabel, yLabel: c.yLabel,
        status: ready ? "info" : "pending",
        empty: base,
        note: c.interpretation || ""
      });
      var visual = ready
        ? sparkBtn(id, buildScatterSvg(c.points), "Open " + c.title)
        : sparkBtn(id, awaitBlock(base), "Open " + c.title);
      html += cardShell("sym-corr",
        "<h3>" + esc(c.title) + "</h3>" +
        '<p class="sym-fine">' + esc(c.xLabel || "x") + " · " + esc(c.yLabel || "y") + " · n=" + esc(c.n) + "</p>" +
        (ready ? '<div class="sym-badges">' + pill("r " + Number(c.r).toFixed(2), "info") + pill(c.strength || "", "ok") + "</div>" : pill(base, "pending")) +
        (c.interpretation ? '<p class="sym-muted">' + esc(c.interpretation) + "</p>" : "") +
        visual +
        renderExplain(packExplain(c.explain))
      );
    });
    html += "</div>";
    return html;
  }

  function renderImprovements() {
    var imp = enr().improvements || {};
    var html = '<div class="sym-sec"><h3>Week over week &amp; 30-day baseline</h3></div><div class="sym-grid g2">';
    arr(imp.weeklyComparisons).forEach(function (w) {
      var wkMap = { steps: "steps", activeKcal: "active_kcal", km: "distance", sleepHours: "sleep", rhr: "rhr", hrv: "hrv" };
      var wkMetric = arr(data.watch && data.watch.metrics).filter(function (m) { return m.id === wkMap[w.id]; })[0];
      var wkBand = wkMetric ? wkMetric.optBand : null;
      var id = regHist("wk-" + w.id, {
        title: w.label, unit: w.unit, points: w.history, status: w.direction === "up" ? "ok" : "pending", optBand: wkBand,
        optLabel: w.optimalForYou || (w.explain && w.explain.optimalForYou)
      });
      var delta = num(w.deltaPct);
      var deltaTxt = delta == null ? "—" : ((delta > 0 ? "+" : "") + fmtNum(delta) + "%");
      var thin = w.direction === "insufficient";
      html += cardShell("sym-weekly",
        '<div class="sym-kpi-top"><h3>' + esc(w.label) + "</h3>" + pill(thin ? "Need more days" : (w.direction || ""), tone(w.direction)) + "</div>" +
        '<div class="sym-val"><b>' + esc(deltaTxt) + "</b><span>" + esc(w.unit || "") + "</span></div>" +
        '<p class="sym-muted">Recent ' + esc(fmtNum(w.recentAvg)) + " (" + esc(w.recentDays) + "d) · Prior " + esc(fmtNum(w.priorAvg)) + " (" + esc(w.priorDays) + "d) · 30d " + esc(fmtNum(w.baseline30Avg)) + " (" + esc(w.baselineDays) + "d)</p>" +
        (thin ? '<p class="sym-fine">Not enough paired days for a stable week-over-week read.</p>' : "") +
        sparkBtn(id, buildSparkSvg(w.history, wkBand, w.direction === "up" ? "ok" : "watch"), "Open " + (w.label || "trend")) +
        renderExplain(packExplain(w.explain, { optimalForYou: w.optimalForYou }))
      );
    });
    html += '</div><div class="sym-sec"><h3>Streaks</h3></div><div class="sym-grid g3">';
    arr(imp.streaks).forEach(function (s) {
      var id = regHist("st-" + s.id, { title: s.title, unit: s.unit, points: s.history, status: "ok", optLabel: s.explain && s.explain.optimalForYou });
      html += cardShell("sym-streak",
        "<h3>" + esc(s.title) + "</h3>" +
        '<div class="sym-stats"><div class="sym-stat"><span>In window</span><b>' + esc(s.count) + "</b></div>" +
          '<div class="sym-stat"><span>Current run</span><b>' + esc(s.currentRun) + "</b></div>" +
          '<div class="sym-stat"><span>Best run</span><b>' + esc(s.bestRun) + "</b></div>" +
          '<div class="sym-stat"><span>Window</span><b>' + esc(s.windowDays) + "d</b></div></div>" +
        '<p class="sym-fine">Threshold ' + esc(fmtNum(s.threshold)) + " " + esc(s.unit || "") + "</p>" +
        sparkBtn(id, buildSparkSvg(s.history, null, "ok"), "Open streak history") +
        renderExplain(packExplain(s.explain))
      );
    });
    html += '</div><div class="sym-sec"><h3>Documented Wins</h3><p class="sym-muted">' + arr(imp.wins).length + "</p></div>";
    arr(imp.wins).forEach(function (w) {
      var id = regHist("win-" + w.id, { title: w.title, points: w.history, status: "ok", optLabel: w.explain && w.explain.optimalForYou });
      html += cardShell("sym-win",
        '<div class="sym-kpi-top"><div class="sym-kicker">' + esc(w.domain || "") + "</div>" + pill(w.deltaLabel || "", "ok") + "</div>" +
        "<h3>" + esc(w.title) + "</h3>" +
        '<p class="sym-muted">' + esc(w.before || "—") + " → " + esc(w.after || "—") + "</p>" +
        sparkBtn(id, buildSparkSvg(w.history, null, "ok"), "Open win chart") +
        (cleanPoints(w.history).length < 2 ? '<p class="sym-fine">1 measurement — retest adds trend</p>' : "") +
        renderExplain(packExplain(w.explain))
      );
    });
    return html;
  }

  function bloodMatch(m, f) {
    if (f === "all") return true;
    if (f === "priority") return m.status === "prio";
    if (f === "watch") return m.status === "watch";
    if (f === "optimal") return m.status === "ok";
    var map = { horm: "horm", cardio: "cardio", nutr: "nutr", muscle: "muscle", metab: "metab" };
    if (map[f]) return arr(m.groups).indexOf(map[f]) !== -1;
    return true;
  }

  function renderBlood() {
    var b = data.blood || {};
    var markers = arr(b.markers);
    var filters = [
      ["all", "All"], ["priority", "Priority"], ["watch", "Watch"], ["optimal", "Optimal"],
      ["horm", "Hormones"], ["cardio", "Cardio"], ["nutr", "Nutrients"], ["muscle", "Muscle/Liver"], ["metab", "Metabolic"]
    ];
    var chips = filters.map(function (f) {
      var n = markers.filter(function (m) { return bloodMatch(m, f[0]); }).length;
      return '<button type="button" class="sym-chip' + (bloodFilter === f[0] ? " on" : "") + '" data-bfilter="' + f[0] + '">' + esc(f[1]) + " (" + n + ")</button>";
    }).join("");
    var shown = markers.filter(function (m) { return bloodMatch(m, bloodFilter); });
    var headEx = packExplain({
      what: "Laboratory markers from the latest blood panel stored in this payload.",
      how: "Each row places the single result on your optimal band and the laboratory standard range.",
      read: b.summary || "",
      optimalForYou: b.retestTarget ? ("Retest target: " + b.retestTarget) : "",
      improve: "Open a row for the personal improvement note and the next check.",
      nextCheck: b.retestTarget || ""
    });
    var html = '<div class="sym-banner"><div class="sym-score"><div><div class="sym-kicker">Bloodwork</div><div class="big">' + esc(b.overallScore != null ? String(b.overallScore) : "—") + "<span>/100</span></div></div>" +
      '<div><b>' + esc(b.lab || "") + (b.dateLabel ? " · " + esc(b.dateLabel) : "") + "</b>" +
      '<p class="sym-muted">' + esc(b.summary || "") + "</p>" +
      (b.retestTarget ? '<p class="sym-fine">Retest target: ' + esc(b.retestTarget) + "</p>" : "") + "</div></div>" +
      renderExplain(headEx) + "</div>";
    html += '<div class="sym-chips">' + chips + "</div>";
    shown.forEach(function (m) {
      var std = parseRange(m.stdLabel);
      var pts = [{ d: b.dateLabel || b.date || "Result", v: m.v }];
      var id = regHist("b-" + m.id, {
        kind: "range",
        title: m.name,
        subtitle: "1 measurement — retest adds trend",
        unit: m.unit,
        status: m.status,
        value: m.v,
        optBand: m.opt,
        std: std,
        optLabel: m.optLabel,
        points: pts,
        note: m.stdLabel ? ("Standard: " + m.stdLabel) : ""
      });
      var doc = m.guidance && m.guidance.doctorFlag;
      html += cardShell("sym-marker",
        '<div class="sym-row3"><div><div class="sym-mname">' + esc(m.name) + "</div>" +
          (m.note ? '<div class="sym-mnote">' + esc(m.note) + "</div>" : "") +
          '<div class="sym-fine">Optimal: ' + esc(m.optLabel || "") + (m.stdLabel ? " · Standard: " + esc(m.stdLabel) : "") + "</div></div>" +
          '<div><div class="sym-mval">' + esc(fmtNum(m.v)) + "<small>" + esc(m.unit || "") + "</small></div>" +
          '<div class="sym-badges">' + pill(m.score || m.status, tone(m.status)) + (doc ? pill("Doctor Review", "doc") : "") + "</div></div>" +
          "<div>" + sparkBtn(id, buildRangeSvg(m.v, m.opt, std, m.status), "Open " + m.name + " range") +
          '<p class="sym-fine">1 measurement — retest adds trend</p>' +
          '<div class="sym-legend"><span><i class="lg-opt"></i>Optimal</span><span><i class="lg-std"></i>Standard</span></div></div></div>' +
        renderExplain(packExplain(m.explain, m.guidance, { optimalForYou: m.optLabel }))
      );
    });
    return html;
  }

  function renderGi() {
    var g = data.gimap || {};
    var markers = arr(g.markers);
    var flags = markers.filter(function (m) { return m.guidance && m.guidance.doctorFlag; });
    var banner = "";
    if (flags.length) {
      banner = '<div class="sym-doc-banner"><span class="sym-pill doc">Doctor Review</span><h3>Clinical flags for physician review</h3>' +
        flags.map(function (m) { return "<p><b>" + esc(m.name) + "</b> — " + esc(m.guidance.doctorFlag) + "</p>"; }).join("") + "</div>";
    }
    var headEx = packExplain({
      what: "Two stool panels compared on the same markers.",
      how: "Each row draws the earlier result and the later result, with the change carried on the marker.",
      read: g.summary || "",
      optimalForYou: "Use each marker's own optimal band. A move toward that band is the win condition.",
      improve: "Follow the marker note for food, retest timing, and when a clinician should see the flag.",
      nextCheck: (g.labelB || "Later panel") + " is the latest draw. Schedule the next panel from the protocol roadmap."
    });
    var html = '<div class="sym-banner"><div class="sym-kicker">GI-MAP</div><h3>' + esc(g.labelA || "Earlier") + " → " + esc(g.labelB || "Later") + "</h3>" +
      '<p class="sym-muted">' + esc(g.labA || "") + (g.labB ? " vs " + esc(g.labB) : "") + "</p>" +
      '<p>' + esc(g.summary || "") + "</p>" + renderExplain(headEx) + "</div>" + banner;
    markers.forEach(function (m) {
      var dA = looksLikeDate(g.dateA) ? g.dateA : (g.labelA || g.dateA || "A");
      var dB = looksLikeDate(g.dateB) ? g.dateB : (g.labelB || g.dateB || "B");
      var pts = [{ d: dA, v: m.aN }, { d: dB, v: m.bN }];
      var id = regHist("g-" + m.id, {
        title: m.name,
        subtitle: (m.delta || "") + (g.labelA && g.labelB ? " · " + g.labelA + " → " + g.labelB : ""),
        unit: m.unit,
        status: m.status,
        optBand: m.optBand,
        optLabel: m.guidance && m.guidance.optimalForYou,
        points: pts
      });
      var doc = m.guidance && m.guidance.doctorFlag;
      html += cardShell("sym-gi",
        '<div class="sym-row3"><div><div class="sym-mname">' + esc(m.name) + "</div>" +
          (m.note ? '<div class="sym-mnote">' + esc(m.note) + "</div>" : "") +
          '<div class="sym-fine">' + esc(m.ref || "") + "</div></div>" +
          '<div><div class="sym-ab"><div><span>' + esc(g.labelA || "A") + "</span><b>" + esc(m.a) + "</b></div>" +
            '<div><span>' + esc(g.labelB || "B") + "</span><b>" + esc(m.b) + "</b></div></div>" +
            '<div class="sym-delta ' + tone(m.status) + '">' + esc(m.delta || "") + "</div>" +
            '<div class="sym-badges">' + pill(m.statusLabel || m.status, tone(m.status)) + (doc ? pill("Doctor Review", "doc") : "") + "</div></div>" +
          "<div>" + sparkBtn(id, buildSparkSvg(pts, m.optBand, m.status), "Open " + m.name + " trend") + "</div></div>" +
        renderExplain(packExplain(m.explain, m.guidance))
      );
    });
    return html;
  }

  function renderProtocol() {
    var sched = enr().supplementSchedule || {};
    var slots = arr(sched.slots);
    var slotPts = slots.map(function (s) { return { d: s.time, v: arr(s.items).length }; });
    var sid = regHist("sched", { title: "Items per time slot", unit: "items", points: slotPts, status: "info", optLabel: sched.explain && sched.explain.optimalForYou });
    var html = '<div class="sym-sec"><h3>Supplement Schedule</h3></div>' + cardShell("sym-sched",
      slots.map(function (sl) {
        return '<div class="sym-slot"><h4>' + esc(sl.time) + "</h4>" + arr(sl.items).map(function (it) {
          return '<div class="sym-item"><div class="sym-item-top"><b>' + esc(it.name) + "</b>" + pill(it.status, tone(it.status)) + "</div>" +
            (it.dose ? '<p class="sym-muted">' + esc(it.dose) + "</p>" : "") +
            (it.why ? '<p class="sym-sub">' + esc(it.why) + "</p>" : "") +
            rowSpark("supp-" + esc(sl.time || "") + "-" + esc(it.name), it.name + " intake history", [], "info", "", "No intake history logged yet — daily check-offs will build this chart") +
            rowExplain({
              what: it.name + (it.dose ? " — " + it.dose : "") + ", taken: " + (sl.time || "") + ".",
              how: it.why || "",
              read: "Status: " + (it.status || "active") + ". The reason line links this item to the lab finding it targets.",
              optimalForYou: (sched.explain && sched.explain.optimalForYou) || "Take consistently at the planned time; introduce new items a few days apart.",
              improve: "Keep timing consistent and note tolerance; review at the next retest.",
              nextCheck: "Review at the next scheduled retest."
            }) + "</div>";
        }).join("") + "</div>";
      }).join("") +
      sparkBtn(sid, buildSparkSvg(slotPts, null, "info"), "Open schedule chart") +
      '<p class="sym-fine">Bar shows how many items sit in each slot.</p>' +
      renderExplain(packExplain(sched.explain))
    );
    var paused = arr(sched.pausedOrParked);
    var pid = regHist("paused", {
      title: "Paused or parked",
      points: paused.map(function (p, i) { return { d: p.name, v: i + 1 }; }),
      status: "watch",
      note: "These are decisions, not a dose trend.",
      optLabel: sched.explain && sched.explain.optimalForYou
    });
    html += cardShell("sym-paused",
      "<h3>Paused / Parked</h3>" +
      (paused.length ? paused.map(function (p) {
        return '<div class="sym-item"><div class="sym-item-top"><b>' + esc(p.name) + "</b>" + pill(p.action || "Paused", "watch") + "</div><p>" + esc(p.why || "") + "</p>" +
        rowSpark("paused-" + esc(p.name), p.name, [], "watch", "", "Paused — no dose history while parked") +
        rowExplain({
          what: p.name + " — " + (p.action || "paused") + ".",
          how: "Paused or parked items are intentionally kept out of the active daily stack.",
          read: p.why || "",
          optimalForYou: "Only restart a parked item when the reason for pausing no longer applies.",
          improve: p.why || "",
          nextCheck: "Review at the next retest or doctor visit."
        }) + "</div>";
      }).join("") : '<p class="sym-muted">Nothing parked.</p>') +
      sparkBtn(pid, paused.length ? buildSparkSvg(paused.map(function (p, i) { return { d: String(i + 1), v: 1 }; }), null, "watch") : awaitBlock("No paused items."), "Open paused list") +
      renderExplain(packExplain(sched.explain, { what: "Items intentionally not in the active daily stack.", read: "Each line is a pause or park decision with the reason stored in the recorded data." }))
    );
    var road = arr(sched.retestRoadmap);
    var rid = regHist("retest", {
      title: "Retest roadmap",
      points: road.map(function (r, i) { return { d: r.window || ("Step " + (i + 1)), v: i + 1 }; }),
      status: "info",
      optLabel: sched.explain && sched.explain.nextCheck
    });
    html += cardShell("sym-retest",
      "<h3>Retest Roadmap</h3>" +
      road.map(function (r) {
        return '<div class="sym-item"><div class="sym-kicker">' + esc(r.window || "") + "</div><b>" + esc(r.target || "") + "</b><p>" + esc(r.items || "") + "</p>" +
        rowSpark("road-" + esc(r.window || ""), "Retest step " + (r.window || ""), [], "info", "", "Step " + (road.indexOf(r) + 1) + " of " + road.length + " — results appear here after the retest") +
        rowExplain({
          what: "Retest roadmap step: " + (r.window || "") + ".",
          how: "Each step lists what to review or retest in that time window.",
          read: (r.target ? r.target + ": " : "") + (r.items || ""),
          optimalForYou: "Retest under comparable conditions (rested, same lab) so changes are meaningful.",
          improve: "Prepare as listed and bring the latest results to the review.",
          nextCheck: r.window || ""
        }) + "</div>";
      }).join("") +
      sparkBtn(rid, buildSparkSvg(road.map(function (r, i) { return { d: r.window || String(i + 1), v: i + 1 }; }), null, "info"), "Open roadmap") +
      renderExplain(packExplain(sched.explain, data.plan && data.plan.retest && data.plan.retest.explain, { optimalForYou: sched.explain && sched.explain.optimalForYou }))
    );

    html += '<div class="sym-sec"><h3>Practices</h3><p class="sym-muted">Sauna · Morning swim · Gym · Yoga</p></div><div class="sym-grid g2">';
    ["sauna", "morningSwim", "gym", "yoga"].forEach(function (key) {
      var pr = data.practices && data.practices[key];
      if (!pr) return;
      var st = computePracticeStats(pr);
      var target = Number(pr.targetPerWeek) || 0;
      var pct = target ? Math.max(0, Math.min(100, (st.weekCount / target) * 100)) : 0;
      var id = regHist("pr-" + pr.id, {
        title: pr.name,
        subtitle: pr.targetLabel || "",
        unit: pr.unit || "min",
        status: st.total ? "ok" : "pending",
        optBand: pr.optBand,
        optLabel: pr.optLabel || (pr.guidance && pr.guidance.optimalForYou),
        points: st.points,
        empty: "Awaiting the first logged session"
      });
      var planned = arr(pr.planned).map(function (s) {
        return '<p class="sym-fine">Planned ' + esc(s.date || "") + (s.time ? " · " + esc(s.time) : "") + (s.durationMin ? " · " + esc(fmtNum(s.durationMin)) + " min" : "") + (s.note ? " · " + esc(s.note) : "") + "</p>";
      }).join("");
      html += cardShell("sym-practice",
        '<div class="sym-kpi-top"><h3>' + esc(pr.name) + "</h3>" + pill(st.total ? (st.weekCount + "/" + target + " this week") : "Awaiting first session", st.weekCount >= target && target ? "ok" : "pending") + "</div>" +
        (pr.subtitle ? '<p class="sym-muted">' + esc(pr.subtitle) + "</p>" : "") +
        '<div class="sym-progress" aria-hidden="true"><span style="width:' + pct.toFixed(1) + '%"></span></div>' +
        '<p class="sym-fine">' + esc(pr.targetLabel || "") + (pr.optLabel ? " · " + esc(pr.optLabel) : "") + "</p>" +
        planned +
        (st.points.length ? sparkBtn(id, buildSparkSvg(st.points, pr.optBand, "ok"), "Open " + pr.name + " history")
          : sparkBtn(id, awaitBlock("Awaiting the first logged session. The weekly bar stays at zero until a session is synced."), "Open " + pr.name + " chart")) +
        renderExplain(packExplain(pr.explain, pr.guidance, { optLabel: pr.optLabel }))
      );
    });
    html += "</div>";
    return html;
  }

  function renderSmoke() {
    var sf = data.smokeFree;
    if (!sf) return '<div class="sym-card">Smoke-free tracker is not in this payload.</div>';
    var note = enr().smokeFreeNote || {};
    var ms = sfElapsedMs();
    var pt = sfParts(ms);
    var phase = activePhase(sf, pt.hours);
    var nxt = nextMilestone(sf, pt.hours);
    var rate = (sf.currency || "") + (sf.costPerDayEur != null ? fmtNum(sf.costPerDayEur) : "—") + " / 24 h";
    var banner = "";
    if (note.bannerTitle || note.bannerBody) {
      banner = '<div class="sym-banner warn"><span class="sym-pill sev-high">' + esc(note.unconfirmedRestart ? "Unconfirmed restart" : "Notice") + "</span><h3>" + esc(note.bannerTitle || "Notice") + "</h3><p>" + esc(String(note.bannerBody || "").replace(/payload\.json/g, "the recorded data")) + '</p><p class="sym-fine">The live timer keeps the recorded quit time from the recorded data.</p></div>';
    }
    var projPts = arr(sf.projections).map(function (p) { return { d: p.label, v: p.eur }; });
    var moneyId = regHist("sf-money", { title: "Projected savings", unit: sf.currency || "", points: projPts, status: "ok" });
    var curveId = regHist("sf-curves", {
      kind: "curves",
      title: "Recovery curves",
      subtitle: "Four published tracks with your elapsed time marked",
      curvesHtml: buildRecoverySvg(sf, pt.hours),
      optLabel: "Stay on the recorded quit time so the marker keeps moving right."
    });
    var hourPts = arr(sf.milestones).map(function (m) { return { d: m.timeLabel || m.title, v: m.hours }; });
    var mileId = regHist("sf-miles", { title: "Milestone hours", unit: "h", points: hourPts, status: "info" });
    var ovEx = packExplain(sf.explainOverview, {
      optimalForYou: "Continuous abstinence from the recorded quit time. Savings accrue at " + rate + ".",
      improve: sf.explainOverview && sf.explainOverview.use,
      nextCheck: "The clock updates every second from the recorded quit time."
    });
    var curveEx = packExplain(sf.explainCurves, {
      optimalForYou: "Remain smoke-free so each recovery track can finish on its published window.",
      improve: sf.explainCurves && sf.explainCurves.use,
      nextCheck: "Gauges refill from elapsed hours. Confirm the quit time if a restart was real."
    });
    var html = banner + '<div class="sym-grid g2">';
    html += cardShell("sym-sf-card",
      '<div class="sym-kicker">Smoke-free clock</div><h3>' + esc(sf.quitLabel || "Recorded quit") + "</h3>" +
      '<div class="sym-clock"><div><b data-sf-d>' + pt.d + '</b><span>Days</span></div><div><b data-sf-h>' + pad2(pt.h) + '</b><span>Hours</span></div>' +
        '<div><b data-sf-m>' + pad2(pt.m) + '</b><span>Minutes</span></div><div><b data-sf-s>' + pad2(pt.s) + "</b><span>Seconds</span></div></div>" +
      (phase ? '<p class="sym-muted">' + esc(phase.title) + " · " + esc(phase.window || "") + "</p>" : "") +
      (nxt ? '<p class="sym-fine">Next: ' + esc(nxt.title) + " · " + esc(nxt.timeLabel || "") + "</p>" : '<p class="sym-fine">All listed milestones are unlocked.</p>') +
      sparkBtn(mileId, buildSparkSvg(hourPts, null, "info"), "Open milestone hours") +
      renderExplain(ovEx)
    );
    html += cardShell("sym-sf-card",
      '<div class="sym-kicker">Savings · ' + esc(rate) + '</div><div class="sym-eur" data-sf-eur>' + esc(fmtEur(ms, sf.costPerDayEur, sf.currency)) + "</div>" +
      '<p class="sym-muted">Live counter from the recorded quit time. Rate comes from the recorded data.</p>' +
      arr(sf.projections).map(function (p) {
        return '<div class="sym-proj"><span>' + esc(p.label) + "</span><b>" + esc((sf.currency || "") + fmtNum(p.eur)) + "</b></div>";
      }).join("") +
      (sf.hdlLink ? '<p class="sym-fine">' + esc(sf.hdlLink) + "</p>" : "") +
      sparkBtn(moneyId, buildSparkSvg(projPts, null, "ok"), "Open savings projection") +
      renderExplain(packExplain(ovEx, { what: "Money not spent on nicotine, counted from the recorded quit time.", optimalForYou: rate + " set aside beats buying another pack." }))
    );
    html += "</div>";
    html += cardShell("sym-sf-card",
      "<h3>Recovery curves</h3>" +
      '<button type="button" class="sym-spark" data-hist="' + esc(curveId) + '" aria-label="Open recovery curves">' + buildRecoverySvg(sf, pt.hours) + "</button>" +
      '<div class="sym-legend">' + arr(sf.tracks).map(function (tr) {
        return '<span><i style="background:' + safeColor(tr.color) + '"></i>' + esc(tr.name) + "</span>";
      }).join("") + "</div>" +
      renderExplain(curveEx)
    );
    html += '<div class="sym-sec"><h3>Gauges</h3></div><div class="sym-grid g3">';
    arr(sf.gauges).forEach(function (g) {
      var gp = Math.max(0, Math.min(100, (pt.hours / Number(g.targetH || 1)) * 100));
      var gid = regHist("sf-g-" + g.id, {
        title: g.name,
        subtitle: g.label || "",
        points: [{ d: "Start", v: 0 }, { d: "Now", v: Math.min(Number(g.targetH) || 0, pt.hours) }, { d: "Target", v: Number(g.targetH) || 0 }],
        unit: "h",
        status: "info",
        optLabel: g.label
      });
      html += cardShell("sym-sf-card",
        '<div class="sym-kpi-top"><h3>' + esc(g.name) + "</h3>" + pill(g.cat || "", "info") + "</div>" +
        '<div class="sym-progress"><span data-sf-gbar="' + esc(g.id) + '" style="width:' + gp.toFixed(1) + '%;background:' + safeColor(g.color, "#22d3ee") + '"></span></div>' +
        '<p class="sym-fine"><span data-sf-gpct="' + esc(g.id) + '">' + (gp >= 100 ? "100%" : gp.toFixed(gp < 10 ? 1 : 0) + "%") + "</span> · " + esc(g.label || "") + (g.source ? " · " + esc(g.source) : "") + "</p>" +
        sparkBtn(gid, buildSparkSvg([{ d: "Start", v: 0 }, { d: "Now", v: Math.min(Number(g.targetH) || 0, pt.hours) }, { d: "Target", v: Number(g.targetH) || 0 }], null, "info"), "Open " + g.name) +
        renderExplain(packExplain(sf.explainCurves, { optimalForYou: g.label || g.name, nextCheck: g.source || "", what: g.name, read: g.label || "" }))
      );
    });
    var phasePts = arr(sf.phases).map(function (ph) { return { d: ph.window || ph.title, v: Number(ph.minH) || 0 }; });
    var phaseId = regHist("sf-phases", { title: "Smoke-free phases", subtitle: "Start hour of each phase", unit: "h", points: phasePts, status: "info" });
    html += '</div><div class="sym-sec"><h3>Phases</h3></div>' + cardShell("sym-sf-card",
      sparkBtn(phaseId, buildSparkSvg(phasePts, null, "info"), "Open phases chart") +
      arr(sf.phases).map(function (ph, i) {
        var on = phase && phase.id === ph.id;
        var endH = ph.maxH != null ? Number(ph.maxH) : null;
        var prog = endH ? Math.max(0, Math.min(100, ((pt.hours - (Number(ph.minH) || 0)) / (endH - (Number(ph.minH) || 0))) * 100)) : (pt.hours >= (Number(ph.minH) || 0) ? 100 : 0);
        return '<div class="sym-phase"><div class="sym-item-top"><h4>' + esc(ph.title) + "</h4>" + (on ? pill("Current", "ok") : pill(ph.window || "", "pending")) + "</div>" +
          '<p>' + esc(ph.focus || "") + "</p>" + (ph.tip ? '<p class="sym-muted">' + esc(ph.tip) + "</p>" : "") +
          (ph.source ? '<p class="sym-fine">' + esc(ph.source) + "</p>" : "") +
          rowSpark("sf-phase-" + i, ph.title, [{ d: "Phase start (h)", v: Number(ph.minH) || 0 }, { d: "Now (h)", v: Math.round(pt.hours * 10) / 10 }].concat(endH ? [{ d: "Phase end (h)", v: endH }] : []), on ? "ok" : "info", ph.window || "", "") +
          '<p class="sym-fine">Progress through this phase: ' + prog.toFixed(0) + "%</p>" +
          rowExplain({
            what: ph.title + (ph.window ? " (" + ph.window + ")" : ""),
            how: ph.focus || "",
            read: (on ? "This is the current phase. " : "") + (ph.tip || ""),
            optimalForYou: "Stay smoke-free through this phase; each completed phase marks measurable recovery.",
            improve: ph.tip || "",
            nextCheck: ph.source || ""
          }) + "</div>";
      }).join("") +
      renderExplain(curveEx)
    );
    html += '<div class="sym-sec"><h3>Milestones</h3></div>' + cardShell("sym-sf-card",
      sparkBtn(mileId, buildSparkSvg(hourPts, null, "info"), "Open milestones") +
      arr(sf.milestones).map(function (m, i) {
        var done = pt.hours >= Number(m.hours);
        return '<div class="sym-mile"><div class="sym-item-top"><h4>' + esc(m.title) + "</h4>" + pill(done ? "Unlocked" : (m.timeLabel || ""), done ? "ok" : "pending") + "</div>" +
          '<p class="sym-fine">' + esc(m.timeLabel || "") + (m.cat ? " · " + esc(m.cat) : "") + (m.source ? " · " + esc(m.source) : "") + "</p>" +
          '<p>' + esc(m.detail || "") + "</p>" +
          rowSpark("sf-mile-" + i, m.title, [{ d: "Start", v: 0 }, { d: "Now (h)", v: Math.round(pt.hours * 10) / 10 }, { d: "Milestone (h)", v: Number(m.hours) || 0 }], done ? "ok" : "pending", m.timeLabel || "", "") +
          rowExplain({
            what: m.title,
            how: "Unlocks once the smoke-free time reaches " + (m.timeLabel || "its threshold") + ".",
            read: m.detail || "",
            optimalForYou: "Reached — " + (m.timeLabel || "") + " smoke-free.",
            improve: "Keep going; the counter advances on its own while you stay smoke-free.",
            nextCheck: m.source || ""
          }) + "</div>";
      }).join("") +
      renderExplain(packExplain(ovEx, { what: "Timed milestones counted from the recorded quit time.", how: "Each row unlocks when elapsed hours pass its threshold." }))
    );
    return html;
  }

  function render(opts) {
    if (!data) return;
    opts = opts || {};
    var keep = null;
    if (opts.keepModal && modalSpec && modalSpec._id) {
      keep = {
        id: modalSpec._id,
        preset: chartState ? chartState.preset : "all",
        start: chartState ? chartState.view.start : null,
        end: chartState ? chartState.view.end : null
      };
    }
    historyRegistry = {};
    chartState = null;
    modalSpec = null;
    var o = overlay();
    var ldSavedScroll = ldSaveScroll(o);
    var body = "";
    if (section === "watch") body = renderWatch();
    else if (section === "improvements") body = renderImprovements();
    else if (section === "blood") body = renderBlood();
    else if (section === "gimap") body = renderGi();
    else if (section === "protocol") body = renderProtocol();
    else if (section === "smokefree") body = renderSmoke();
    else body = renderOverview();

    var tabs = [
      ["overview", "Overview"],
      ["watch", "Watch & Sleep"],
      ["improvements", "Improvements"],
      ["blood", "Bloodwork"],
      ["gimap", "GI-MAP"],
      ["protocol", "Protocol"],
      ["smokefree", "Smoke-Free"]
    ];
    var meta = data.meta || {};
    o.innerHTML =
      '<div class="wh-app">' +
        '<header class="sym-head"><div class="wh-top">' +
          '<div><div class="wh-eyebrow">Private encrypted view' + (meta.timezone ? " · " + esc(meta.timezone) : "") + "</div>" +
            "<h2>" + esc(meta.title || "Symbiosis") + "</h2>" +
            '<div class="wh-muted">' + esc(meta.subtitle || "") + "</div>" +
            '<div class="sym-fresh"><span class="sym-dot"></span><span>Updated <strong data-age-iso="' + esc(meta.snapshotIso || meta.generatedAt || "") + '">' + esc(fmtAge(meta.snapshotIso || meta.generatedAt)) + "</strong></span>" +
            '<span class="sym-live"><span class="sym-dot"></span> Auto-refresh 60s</span></div></div>' +
          '<div class="sym-top-actions wh-top-actions">' +
            '<button type="button" class="sym-btn ghost" id="wh-refresh-now">Sync</button>' +
            '<button type="button" class="sym-btn" id="wh-lock-now">Lock</button>' +
          "</div></div></header>" +
          '<div class="wh-tabs sym-tabs" role="tablist" aria-label="Symbiosis sections">' +
            tabs.map(function (t) {
              return '<button type="button" role="tab" data-sec="' + t[0] + '" aria-selected="' + (section === t[0] ? "true" : "false") + '" class="' + (section === t[0] ? "on" : "") + '">' + t[1] + "</button>";
            }).join("") +
          "</div>" +
        '<div class="wh-body">' + body + "</div>" +
        (meta.note ? '<p class="sym-foot">' + esc(meta.note) + "</p>" : "") +
      "</div>" +
      '<div class="sym-modal-bg" id="sym-modal-bg" hidden></div>';
    ldRestoreScroll(o, ldSavedScroll);
    startLiveDayTimer();
    startSfTimer();
    tickSmokeFree();
    if (keep && historyRegistry[keep.id]) openModal(keep.id, keep);
  }

  function onRootClick(e) {
    var t = e.target;
    if (!t || !t.closest) return;
    if (t.id === "sym-modal-bg" || t.closest("#sym-modal-x")) { closeModal(); return; }
    var rangeBtn = t.closest("[data-range]");
    if (rangeBtn && chartState) { applyPreset(rangeBtn.getAttribute("data-range")); return; }
    var actBtn = t.closest("[data-act]");
    if (actBtn && chartState) { doChartAct(actBtn.getAttribute("data-act")); return; }
    if (t.closest("#wh-refresh-now")) { pollLatest(true); return; }
    if (t.closest("#wh-lock-now")) { doLock(); return; }
    var bf = t.closest("[data-bfilter]");
    if (bf) { bloodFilter = bf.getAttribute("data-bfilter"); render(); return; }
    var hist = t.closest("[data-hist]");
    if (hist && !t.closest(".sym-modal")) { openModal(hist.getAttribute("data-hist")); return; }
    var sec = t.closest("[data-sec]");
    if (sec && sec.getAttribute("data-sec")) { section = sec.getAttribute("data-sec"); render(); }
  }

  window.addEventListener("keydown", function (e) {
    if (e.key === "Escape" && modalSpec) { closeModal(); return; }
    if (!chartState || !modalSpec) return;
    var tag = e.target && e.target.tagName;
    if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;
    var mid = (chartState.view.start + chartState.view.end) / 2;
    if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
      e.preventDefault();
      panBy((e.key === "ArrowLeft" ? -1 : 1) * (chartState.view.end - chartState.view.start) * 0.25);
      paintTimeChart();
    } else if (e.key === "+" || e.key === "=") {
      e.preventDefault();
      zoomAround(0.8, mid);
      paintTimeChart();
    } else if (e.key === "-" || e.key === "_") {
      e.preventDefault();
      zoomAround(1.25, mid);
      paintTimeChart();
    } else if (e.key === "0") {
      applyPreset(chartState.preset);
    }
  });
  window.addEventListener("popstate", syncOverlayWithUrl);
  window.addEventListener("resize", function () {
    placeOverlay();
    scheduleChartPaint();
  });
  document.addEventListener("visibilitychange", function () {
    if (document.visibilityState === "visible") {
      refreshAges();
      tickSmokeFree();
      tickLiveDay();
      if (Date.now() - lastCheckAt >= 30000) { pollLatest(false); pollSyncStamp(); }
    }
  });
  document.addEventListener("click", function (e) {
    var t = e.target && e.target.closest ? e.target.closest('nav[aria-label="Dashboard tabs"] [role="tab"], nav[aria-label="Dashboard tabs"] a') : null;
    if (!t || t.id === TAB_ID || isStandalone()) return;
    if (isHealthUrl()) {
      var u = new URL(location.href);
      u.searchParams.delete("tab");
      history.replaceState(null, "", u.pathname + u.search + u.hash);
    }
    closeHealth();
  }, true);

  var mo = new MutationObserver(function (muts) {
    var root = document.getElementById("wwd-health-root");
    for (var i = 0; i < muts.length; i++) {
      if (root && (muts[i].target === root || root.contains(muts[i].target))) continue;
      ensureTab();
      return;
    }
  });
  mo.observe(document.documentElement, { childList: true, subtree: true });
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", ensureTab);
  else ensureTab();
})();
