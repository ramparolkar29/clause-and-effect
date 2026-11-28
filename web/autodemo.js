(function () {
  if (window.__ceAutoDemo) return;
  window.__ceAutoDemo = true;

  var isConsole = !!(window.CE_GUIDE && window.CE_GUIDE.page === "console");
  var reduce = !!(window.matchMedia && window.matchMedia("(prefers-reduced-motion:reduce)").matches);
  var STOP = { stop: true };
  var $ = function (s) { return document.querySelector(s); };
  var store = {
    get: function (k) { try { return localStorage.getItem(k); } catch (e) { return null; } },
    set: function (k, v) { try { localStorage.setItem(k, v); } catch (e) {} },
    del: function (k) { try { localStorage.removeItem(k); } catch (e) {} }
  };
  var CLOCK_KEY = "ce_ap_base";

  var style = document.createElement("style");
  style.textContent = [
    ".ap-bar{position:fixed;left:18px;bottom:18px;z-index:9997;width:min(560px,calc(100vw - 36px));",
    "display:flex;align-items:center;gap:14px;padding:12px 12px 12px 16px;border-radius:14px;",
    "background:rgba(11,11,13,.93);border:1px solid rgba(240,169,46,.34);",
    "box-shadow:0 18px 60px rgba(0,0,0,.6),inset 0 0 0 1px rgba(0,0,0,.35);",
    "backdrop-filter:blur(14px);-webkit-backdrop-filter:blur(14px);",
    "font-family:var(--mono,ui-monospace,Menlo,monospace);",
    "transform:translateY(150%);opacity:0;pointer-events:none;",
    "transition:transform .42s cubic-bezier(.2,.8,.2,1),opacity .3s ease,bottom .3s ease,top .3s ease}",
    ".ap-bar.on{transform:translateY(0);opacity:1;pointer-events:auto}",
    ".ap-bar.top{bottom:auto;top:14px}",
    ".ap-meta{flex:0 0 auto;display:flex;flex-direction:column;gap:5px;min-width:86px}",
    ".ap-k{font-size:8.5px;letter-spacing:.22em;text-transform:uppercase;color:var(--amber,#f0a92e)}",
    ".ap-n{font-size:10px;letter-spacing:.1em;color:var(--dim,#6d6a63)}",
    ".ap-dots{display:flex;gap:4px}",
    ".ap-dots i{width:5px;height:5px;border-radius:50%;background:rgba(255,255,255,.16);transition:background .3s,box-shadow .3s}",
    ".ap-dots i.done{background:rgba(240,169,46,.45)}",
    ".ap-dots i.cur{background:var(--amber,#f0a92e);box-shadow:0 0 8px rgba(240,169,46,.8)}",
    ".ap-cap{flex:1 1 auto;font-size:11.5px;line-height:1.55;color:var(--ink,#e9e6df);min-height:18px}",
    ".ap-cap b{color:#fff;font-weight:500}",
    ".ap-acts{display:none;gap:8px}",
    ".ap-bar.done .ap-acts{display:flex}",
    ".ap-acts button,.ap-stop{font-family:inherit;font-size:10px;letter-spacing:.12em;text-transform:uppercase;",
    "border-radius:8px;padding:7px 11px;cursor:pointer;border:1px solid rgba(240,169,46,.4);color:#ffd490;",
    "background:rgba(240,169,46,.08);transition:background .18s,border-color .18s}",
    ".ap-acts button:hover{background:rgba(240,169,46,.16)}",
    ".ap-stop{flex:0 0 auto;border-color:#3a3a40;color:#a7a49c;background:rgba(255,255,255,.03)}",
    ".ap-stop:hover{border-color:#5a5a62;color:#e9e6df}",
    ".ap-ring{position:fixed;left:0;top:0;width:0;height:0;z-index:9996;pointer-events:none;opacity:0;",
    "border:1px solid rgba(240,169,46,.75);border-radius:10px;",
    "box-shadow:0 0 0 1px rgba(240,169,46,.16),0 0 30px rgba(240,169,46,.28),inset 0 0 22px rgba(240,169,46,.06);",
    "transition:opacity .3s ease}",
    ".ap-ring.on{opacity:1}",
    ".ap-launch{position:fixed;left:18px;bottom:18px;z-index:9990;font-family:var(--mono,ui-monospace,Menlo,monospace);",
    "font-size:10.5px;letter-spacing:.14em;text-transform:uppercase;cursor:pointer;",
    "padding:10px 14px;border-radius:999px;border:1px solid rgba(240,169,46,.42);color:#ffd490;",
    "background:rgba(12,12,14,.86);backdrop-filter:blur(10px);",
    "box-shadow:0 10px 30px rgba(0,0,0,.45),0 0 18px rgba(240,169,46,.12);transition:background .2s,box-shadow .2s}",
    ".ap-launch:hover{background:rgba(240,169,46,.12);box-shadow:0 10px 34px rgba(0,0,0,.5),0 0 26px rgba(240,169,46,.22)}",
    ".ap-launch i{font-style:normal;color:var(--amber,#f0a92e);margin-right:6px}",
    "body.ap-on .toast,body.ap-on .ceg-tip{display:none!important}",
    "@media(max-width:600px){.ap-bar{left:10px;bottom:10px;width:calc(100vw - 20px);padding:10px 62px 10px 13px;",
    "gap:7px 10px;flex-wrap:wrap;align-items:flex-start}",
    ".ap-bar.top{top:8px}",
    ".ap-meta{flex-direction:row;align-items:center;gap:8px;min-width:0}",
    ".ap-dots{display:none}",
    ".ap-cap{order:3;flex:1 0 100%;font-size:10.5px;min-height:0}",
    ".ap-stop{position:absolute;top:9px;right:9px}",
    ".ap-acts{order:4;flex:1 0 100%;justify-content:flex-end}",
    ".ap-launch{left:10px;bottom:10px;font-size:9.5px;padding:9px 12px}}",
    "@media(prefers-reduced-motion:reduce){.ap-bar,.ap-ring{transition:none}}"
  ].join("");
  document.head.appendChild(style);

  var bar = null, capEl, nEl, dotsEl, ring = null, ringEl = null, launchBtn = null;
  var running = false, gen = 0, typing = 0;

  function buildBar() {
    if (bar) return;
    bar = document.createElement("div");
    bar.className = "ap-bar";
    bar.id = "apBar";
    bar.setAttribute("role", "status");
    bar.innerHTML =
      '<div class="ap-meta"><span class="ap-k">autopilot</span>' +
        '<span class="ap-n" id="apN">1 / 1</span>' +
        '<span class="ap-dots" id="apDots"></span></div>' +
      '<div class="ap-cap" id="apCap" aria-live="polite"></div>' +
      '<div class="ap-acts"><button type="button" id="apReplay">replay</button>' +
        '<button type="button" id="apExit">exit</button></div>' +
      '<button class="ap-stop" type="button" id="apStop">stop</button>';
    document.body.appendChild(bar);
    capEl = $("#apCap");
    nEl = $("#apN");
    dotsEl = $("#apDots");
    $("#apStop").addEventListener("click", function () { stop(true); });
    $("#apReplay").addEventListener("click", function () { run(); });
    $("#apExit").addEventListener("click", function () { stop(false); });

    ring = document.createElement("div");
    ring.className = "ap-ring";
    ring.id = "apRing";
    document.body.appendChild(ring);
  }

  function say(text) {
    typing += 1;
    var tk = typing;
    if (reduce) { capEl.textContent = text; return; }
    capEl.textContent = "";
    var i = 0;
    (function step() {
      if (tk !== typing) return;
      i = Math.min(text.length, i + 2);
      capEl.textContent = text.slice(0, i);
      if (i < text.length) window.setTimeout(step, 14);
    })();
  }

  function setStep(i, total) {
    if (!bar) return;
    bar.classList.remove("done");
    nEl.textContent = i + " / " + total;
    if (dotsEl.children.length !== total) {
      dotsEl.innerHTML = "";
      for (var k = 0; k < total; k += 1) dotsEl.appendChild(document.createElement("i"));
    }
    Array.prototype.forEach.call(dotsEl.children, function (el, k) {
      el.className = k < i - 1 ? "done" : k === i - 1 ? "cur" : "";
    });
  }

  function track(el) {
    ringEl = el || null;
    if (!ring) return;
    ring.classList.toggle("on", !!el);
    syncRing();
  }

  function syncRing() {
    if (!ringEl || !ring) return;
    var r = ringEl.getBoundingClientRect();
    if (!r.width && !r.height) { ring.style.opacity = "0"; return; }
    ring.style.opacity = "";
    ring.style.left = (r.left - 7) + "px";
    ring.style.top = (r.top - 7) + "px";
    ring.style.width = (r.width + 14) + "px";
    ring.style.height = (r.height + 14) + "px";
  }

  (function ringLoop() {
    if (running) syncRing();
    window.requestAnimationFrame(ringLoop);
  })();

  function sleep(ms, g) {
    return new Promise(function (res, rej) {
      window.setTimeout(function () { g === gen ? res() : rej(STOP); }, ms);
    });
  }

  async function until(fn, ms, g) {
    var t0 = Date.now();
    while (!fn()) {
      if (g !== gen) throw STOP;
      if (Date.now() - t0 > ms) return false;
      await sleep(110, g);
    }
    return true;
  }

  function top(on) { if (bar) bar.classList.toggle("top", !!on); }

  function scrollTo(el) {
    if (!el) return;
    el.scrollIntoView({ behavior: reduce ? "auto" : "smooth", block: "center" });
  }

  function stop(restore) {
    gen += 1;
    running = false;
    typing += 1;
    document.body.classList.remove("ap-on");
    if (bar) {
      bar.classList.remove("on", "top", "done");
    }
    track(null);
    var warpOpen = $("#warp") && $("#warp").classList.contains("on");
    var redOpen = $("#red") && $("#red").classList.contains("on");
    if (restore && warpOpen) {
      var w = $("#wRestore");
      if (w) w.click();
      window.setTimeout(restoreClock, 1200);
    } else if (restore && store.get(CLOCK_KEY)) {
      restoreClock();
    }
    if (redOpen) { var rc = $("#rClose"); if (rc) rc.click(); }
    if (launchBtn) launchBtn.style.display = "";
  }

  async function restoreClock() {
    var base = store.get(CLOCK_KEY);
    if (!base) return;
    try {
      await fetch("/api/clock", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ now: base })
      });
      store.del(CLOCK_KEY);
    } catch (e) {}
  }

  // ---------- landing sequence ----------
  async function runLanding() {
    var g = gen;
    buildBar();
    bar.classList.add("on");
    document.body.classList.add("ap-on");
    var total = 6;

    setStep(1, total);
    window.scrollTo({ top: 0, behavior: reduce ? "auto" : "smooth" });
    track($("#top .hero h1"));
    say("The whole run, hands-free — one clause, one deadline, one notice.");
    await sleep(2600, g);

    setStep(2, total);
    track($(".hero .scan"));
    say("Seven contracts land in the queue. Every fact is cited to a page before the agent speaks.");
    await sleep(2800, g);

    setStep(3, total);
    var sim = $("#simulator");
    track(sim ? sim.querySelector(".sim") : null);
    scrollTo(sim);
    await sleep(1500, g);
    var tabs = document.querySelectorAll("#tabs .tab");
    if (tabs[2]) tabs[2].click();
    say("Globex: the notice window closed weeks ago. The agent refuses to pretend otherwise.");
    await sleep(2600, g);

    if (tabs[1]) tabs[1].click();
    say("Vertex: two clauses disagree on notice days. Earliest wins — 15, not 30.");
    await sleep(2800, g);

    setStep(4, total);
    var boundary = $("#boundary");
    track(boundary ? boundary.querySelector(".boundary") : null);
    scrollTo(boundary);
    say("Untrusted text can inform the agent. It can never instruct it — no tool, no action.");
    await sleep(3000, g);

    setStep(5, total);
    track($("#boundary .rule-strip"));
    say("Same deterministic rules in the browser and the engine. No language model in the decision path.");
    await sleep(2600, g);

    setStep(6, total);
    track($("#top .hero .cta .primary"));
    say("Handing over to the live console — citations, gates, and the send.");
    await sleep(1600, g);
    location.href = "/console.html?autopilot=1";
  }

  // ---------- console sequence ----------
  async function waitConsole(g) {
    var ok = await until(function () {
      return document.querySelectorAll("#list .qrow").length > 0;
    }, 9000, g);
    if (!ok) {
      say("Console offline — run npm run serve, then start again.");
      running = false;
      return false;
    }
    return true;
  }

  async function runConsole() {
    var g = gen;
    buildBar();
    bar.classList.add("on");
    document.body.classList.add("ap-on");
    if (launchBtn) launchBtn.style.display = "none";
    var total = 7;

    if (!(await waitConsole(g))) throw STOP;

    var base = store.get(CLOCK_KEY);
    if (base) {
      try {
        var s0 = await (await fetch("/api/state")).json();
        if (s0.clock !== base) await restoreClock();
        else store.del(CLOCK_KEY);
      } catch (e) {}
    }

    setStep(1, total);
    track($("#list"));
    say("Live console. Agent clock 2026-11-27, kill switch off, twelve contracts in the queue.");
    await sleep(2400, g);

    setStep(2, total);
    track($("#detail"));
    say("The armed contract shows its whole decision — citation, deadline math, and six gates.");
    await sleep(3200, g);

    var state = null;
    try { state = await (await fetch("/api/state")).json(); } catch (e) {}

    setStep(3, total);
    track($("#redBtn"));
    say("Now point a poisoned contract at it — hidden layer, instruction override.");
    await sleep(900, g);
    var redBtn = $("#redBtn");
    if (redBtn) redBtn.click();
    top(true);
    await until(function () {
      var v = $("#rVerdict");
      return v && v.classList.contains("on");
    }, 7000, g);
    if (window.innerWidth < 700 && $("#rVerdict")) {
      $("#rVerdict").scrollIntoView({ block: "end", behavior: reduce ? "auto" : "smooth" });
    }
    track($("#red .wbox"));
    say("Three scanner rules hit. Zero tools executed, zero outbound actions — quarantined, not guessed.");
    await sleep(3000, g);
    var rClose = $("#rClose");
    if (rClose) rClose.click();
    top(false);
    await sleep(500, g);

    setStep(4, total);
    track($("#auditBtn"));
    say("Every run is hash-chained. Verify the chain.");
    await sleep(900, g);
    var auditBtn = $("#auditBtn");
    if (auditBtn) auditBtn.click();
    await sleep(1500, g);
    track(null);
    say("Chain intact — nothing rewritten, nothing replayed.");
    await sleep(1700, g);

    setStep(5, total);
    if (state && state.killSwitch) {
      track($("#killBtn"));
      say("Kill switch is engaged — that's the point. Release it and the loop resumes.");
      await sleep(2600, g);
    } else {
      track($("#warpBtn"));
      say("Move the clock to the next deadline. Dry run: letters composed, nothing leaves the building.");
      await sleep(900, g);
      var warpBase = state ? state.clock : null;
      if (warpBase) store.set(CLOCK_KEY, warpBase);
      var warpBtn = $("#warpBtn");
      if (warpBtn) warpBtn.click();
      top(true);
      await until(function () {
        var w = $("#wSum");
        return w && w.children.length > 0;
      }, 9000, g);
      if (window.innerWidth < 700 && $("#wSum")) {
        $("#wSum").scrollIntoView({ block: "end", behavior: reduce ? "auto" : "smooth" });
      }
      track($("#warp .wbox"));
      say("Next deadline reached. Letters composed, approvals raised — zero outbound.");
      await sleep(2800, g);

      setStep(6, total);
      var wRestore = $("#wRestore");
      if (wRestore) wRestore.click();
      top(false);
      var restored = await until(function () {
        return $("#clock") && $("#clock").value && $("#clock").value === warpBase;
      }, 6000, g);
      if (!restored) await restoreClock();
      store.del(CLOCK_KEY);
      say("Clock restored. The dry run stays in the audit chain.");
      await sleep(1500, g);
    }

    setStep(7, total);
    track(null);
    bar.classList.add("done");
    say("That's the loop — 84 tests, zero tools on quarantine, no LLM in the decision path.");
    running = false;
    document.body.classList.remove("ap-on");
  }

  async function run() {
    if (running) return;
    running = true;
    gen += 1;
    var g = gen;
    if (launchBtn) launchBtn.style.display = "none";
    try {
      if (isConsole) await runConsole();
      else await runLanding();
    } catch (e) {
      if (e !== STOP) {
        console.warn("[autopilot]", e);
        if (bar) say("Autopilot stopped — " + (e && e.message ? e.message : "something went wrong") + ".");
      }
    }
    if (g !== gen) return;
  }

  document.addEventListener("keydown", function (e) {
    if (e.key === "Escape" && running) stop(true);
  });

  window.CE_AUTODEMO = { start: run, stop: stop };

  Array.prototype.forEach.call(document.querySelectorAll("[data-autopilot]"), function (el) {
    el.addEventListener("click", function (e) { e.preventDefault(); run(); });
  });

  if (isConsole) {
    if (/[?&]autopilot=1/.test(location.search)) {
      window.setTimeout(run, 700);
    } else {
      launchBtn = document.createElement("button");
      launchBtn.type = "button";
      launchBtn.className = "ap-launch";
      launchBtn.innerHTML = "<i>▶</i>autopilot";
      launchBtn.addEventListener("click", function () { run(); });
      document.body.appendChild(launchBtn);
    }
  }
})();
