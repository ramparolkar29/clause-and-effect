(function () {
  if (window.__cegMounted) return;
  window.__cegMounted = true;

  var cfg = window.CE_GUIDE || {};
  var isConsole = cfg.page === "console";
  var reduce = !!(window.matchMedia && window.matchMedia("(prefers-reduced-motion:reduce)").matches);

  var root = document.createElement("div");
  root.className = "ceg";
  root.innerHTML =
    '<span class="ceg-tether" aria-hidden="true"></span>' +
    '<button class="ceg-bot" type="button" aria-label="Open the C&E guide" aria-expanded="false" aria-controls="cegPanel">' +
      '<canvas width="112" height="92" aria-hidden="true"></canvas>' +
    "</button>" +
    '<span class="ceg-tip">need a hand?</span>';
  document.body.appendChild(root);

  var panel = document.createElement("section");
  panel.className = "ceg-panel";
  panel.id = "cegPanel";
  panel.setAttribute("role", "dialog");
  panel.setAttribute("aria-label", "C&E guide");
  panel.innerHTML =
    '<div class="ceg-head"><span class="ceg-name">C&amp;E guide</span>' +
      '<span class="ceg-tag">scripted · no LLM</span>' +
      '<button class="ceg-x" type="button" aria-label="Close guide">×</button></div>' +
    '<div class="ceg-log" id="cegLog" aria-live="polite"></div>' +
    '<div class="ceg-chips" id="cegChips"></div>' +
    '<form class="ceg-form"><input type="text" placeholder="ask a question…" aria-label="Ask the guide" autocomplete="off" />' +
      '<button class="ceg-send" type="submit" aria-label="Send">→</button></form>';
  document.body.appendChild(panel);

  var bot = root.querySelector(".ceg-bot");
  var canvas = root.querySelector("canvas");
  var log = panel.querySelector("#cegLog");
  var chips = panel.querySelector("#cegChips");
  var input = panel.querySelector("input");
  var ctx = canvas.getContext("2d");

  // ---------- pixel face (same design as the landing pet, 2x) ----------
  var FACE = [
    "00001000000",
    "00011100000",
    "00111111100",
    "01111111110",
    "11111111111",
    "11111111111",
    "11111111111",
    "01111111110",
    "00111111100"
  ];
  var P = 10, S = 8, O = 2;
  var blink = false, glance = 0;
  function face() {
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.fillStyle = "#5fd68d";
    for (var y = 0; y < 9; y++) {
      for (var x = 0; x < 11; x++) {
        if (FACE[y].charAt(x) === "1") ctx.fillRect(x * P + O, y * P + O, S, S);
      }
    }
    ctx.fillStyle = "#0a0a0c";
    if (blink) {
      ctx.fillRect(2 * P + O, 5 * P + 6, 18, 4);
      ctx.fillRect(6 * P + O, 5 * P + 6, 18, 4);
    } else {
      ctx.fillRect(2 * P + O, 4 * P + O, 18, 18);
      ctx.fillRect(6 * P + O, 4 * P + O, 18, 18);
      ctx.fillStyle = "#f0a92e";
      var gx = (glance > 0 ? 1 : 0);
      ctx.fillRect((2 + gx) * P + 5, 4 * P + 7, 8, 8);
      ctx.fillRect((6 + gx) * P + 5, 4 * P + 7, 8, 8);
    }
  }
  face();
  if (!reduce) {
    (function loop() {
      blink = !blink;
      face();
      window.setTimeout(loop, blink ? 130 : 3200 + Math.random() * 2200);
    })();
    window.addEventListener("pointermove", function (e) {
      var r = canvas.getBoundingClientRect();
      glance = e.clientX > r.left + r.width / 2 ? 1 : -1;
    }, { passive: true });
  }

  // ---------- script ----------
  var A = {
    hello: "I'm the C&E guide — every answer is scripted, there's no model behind me. Ask about the agent, the gates, or the demo.",
    about: "The agent reads a contract, cites the pages, runs six policy gates, then either sends the renewal notice, waits for a human, or refuses. Everything it says traces back to a page in the PDF.",
    llm: "No. Policy v0.1 is deterministic TypeScript over cited facts — deadline math, notice window, cap, allowlist, injection scan. Nothing generative sits between evidence and action, and the audit chain records every gate.",
    gates: "Six gates run before any send: citation, injection scan, deadline, clause conflict, standing cap, address allowlist. A miss short-circuits to AWAITING_APPROVAL, NEEDS_HUMAN or BLOCKED_QUARANTINE — never a guess.",
    wrong: "Three brakes: dry-run composes without sending, approvals are single-use and recorded, and the kill switch freezes every gate instantly. When it isn't sure, it asks a human.",
    stack: "TypeScript on Node, libsql/SQLite, node:http + SSE, hash-chained audit. 84 tests on node:test; `npm run serve` boots this console.",
    runConsole: "Moving the clock to the next deadline and sweeping the portfolio in dry-run. Letters get composed, nothing leaves the building.",
    runLanding: "Opening the console live — then I'll move its clock to the next deadline and sweep the portfolio in dry-run.",
    red: "Pointing a poisoned contract at the agent: the hidden-layer payload trips three scanner rules and the run quarantines before any tool is chosen.",
    missed: "I'm a fixed script, not a model — try one of the chips below. That's the point: no LLM in the loop."
  };

  var CHIP_LIST = [
    { label: "what it does", key: "about" },
    { label: "is an LLM deciding?", key: "llm" },
    { label: "safety gates", key: "gates" },
    { label: isConsole ? "time-warp it" : "see it run", key: "run" },
    { label: "try to break it", key: "red" }
  ];

  CHIP_LIST.forEach(function (c) {
    var b = document.createElement("button");
    b.type = "button";
    b.className = "ceg-chip";
    b.textContent = c.label;
    b.addEventListener("click", function () { ask(c.key, c.label); });
    chips.appendChild(b);
  });

  function scrollLog() { log.scrollTop = log.scrollHeight; }

  var typer = null, typerEl = null, typerFull = "";
  function finishTyping() {
    if (typer) { window.clearInterval(typer); typer = null; }
    if (typerEl) { typerEl.textContent = typerFull; typerEl = null; }
  }
  function say(text) {
    finishTyping();
    var el = document.createElement("div");
    el.className = "ceg-msg guide";
    log.appendChild(el);
    scrollLog();
    if (reduce) { el.textContent = text; return; }
    var step = Math.max(1, Math.ceil(text.length / 42));
    var i = 0;
    typerEl = el;
    typerFull = text;
    typer = window.setInterval(function () {
      i += step;
      el.textContent = text.slice(0, i);
      scrollLog();
      if (i >= text.length) {
        window.clearInterval(typer);
        typer = null;
        typerEl = null;
        el.textContent = text;
      }
    }, 18);
  }

  // instant line: the halt guard pauses setInterval, so halt status can't type
  function sayNow(text) {
    finishTyping();
    var el = document.createElement("div");
    el.className = "ceg-msg guide";
    el.textContent = text;
    log.appendChild(el);
    scrollLog();
  }

  function mine(text) {
    var el = document.createElement("div");
    el.className = "ceg-msg me";
    el.textContent = text;
    log.appendChild(el);
    scrollLog();
  }

  function think() {
    var el = document.createElement("div");
    el.className = "ceg-msg think";
    el.textContent = "···";
    log.appendChild(el);
    scrollLog();
    return el;
  }

  function reply(key) {
    var t = think();
    window.setTimeout(function () {
      if (t.parentNode) t.parentNode.removeChild(t);
      say(A[key] || A.missed);
    }, reduce ? 60 : 430);
  }

  function ask(key, label) {
    if (label) mine(label);
    if (key === "run") {
      reply("run");
      window.setTimeout(function () {
        if (isConsole && cfg.actions && cfg.actions.warp) { close(); cfg.actions.warp(); }
        else location.href = "/console.html?warp=1";
      }, reduce ? 200 : 1400);
      return;
    }
    if (key === "red") {
      reply("red");
      window.setTimeout(function () {
        if (isConsole && cfg.actions && cfg.actions.red) { close(); cfg.actions.red(); }
        else location.href = "/console.html?red=1";
      }, reduce ? 200 : 1400);
      return;
    }
    reply(key);
  }

  function match(text) {
    var t = text.toLowerCase();
    if (/(llm|language model|gpt|model|ai\b)/.test(t)) return "llm";
    if (/(break|red|poison|hostile|inject|attack)/.test(t)) return "red";
    if (/(warp|clock|deadline|advance|time)/.test(t)) return "run";
    if (/(safe|gate|guard|protect|quarantin)/.test(t)) return "gates";
    if (/(stack|tech|test|code|typescript|sqlite|node)/.test(t)) return "stack";
    if (/(wrong|fail|mistake|risk|error)/.test(t)) return "wrong";
    if (/(what|how|about|work|agent|do\b)/.test(t)) return "about";
    return "missed";
  }

  // ---------- open / close ----------
  var welcomed = false;
  function open() {
    panel.classList.add("on");
    panel.setAttribute("aria-hidden", "false");
    bot.setAttribute("aria-expanded", "true");
    if (!welcomed) {
      welcomed = true;
      say(A.hello);
    }
    if (!reduce) {
      bot.style.animation = "none";
      void bot.offsetWidth;
      bot.style.animation = "";
    }
    window.setTimeout(function () { input.focus({ preventScroll: true }); }, 60);
  }
  function close() {
    panel.classList.remove("on");
    panel.setAttribute("aria-hidden", "true");
    bot.setAttribute("aria-expanded", "false");
  }

  // kill switch flips html.halted — the guide reports it, once it's been introduced
  var wasHalted = document.documentElement.classList.contains("halted");
  new MutationObserver(function () {
    var isHalted = document.documentElement.classList.contains("halted");
    if (isHalted === wasHalted) return;
    wasHalted = isHalted;
    if (!welcomed) return;
    sayNow(isHalted ? "Halted. Standing by." : "Back online.");
  }).observe(document.documentElement, { attributes: true, attributeFilter: ["class"] });

  root.addEventListener("click", function (e) {
    if (e.target.closest(".ceg-bot")) {
      if (panel.classList.contains("on")) close(); else open();
    }
  });
  panel.querySelector(".ceg-x").addEventListener("click", close);
  document.addEventListener("keydown", function (e) {
    if (e.key === "Escape" && panel.classList.contains("on")) { close(); bot.focus(); }
  });
  panel.querySelector("form").addEventListener("submit", function (e) {
    e.preventDefault();
    var q = input.value.trim();
    if (!q) return;
    input.value = "";
    ask(match(q), q);
  });
})();
