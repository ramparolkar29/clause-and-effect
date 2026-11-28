(function () {
  if (window.__ceSpark) return;
  if (window.matchMedia && window.matchMedia("(prefers-reduced-motion:reduce)").matches) return;
  window.__ceSpark = true;

  var AMBER = "240,169,46";
  var HOT = "255,231,176";

  var cv = document.createElement("canvas");
  cv.setAttribute("aria-hidden", "true");
  cv.style.cssText = "position:fixed;inset:0;pointer-events:none;z-index:9998;width:100%;height:100%";
  document.body.appendChild(cv);
  var ctx = cv.getContext("2d");
  var dpr = Math.min(2, window.devicePixelRatio || 1);

  function size() {
    cv.width = Math.round(innerWidth * dpr);
    cv.height = Math.round(innerHeight * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }
  size();
  window.addEventListener("resize", size);

  var sparks = [], drops = [], rings = [], glows = [], arcs = [], orbits = [];
  var last = 0, raf = null, prevTs = 0;

  function ring(x, y, delay, scale) {
    rings.push({ x: x, y: y, t: 0, delay: delay || 0, scale: scale || 1 });
  }

  function spawnSparks(x, y, n, speed, spreadUp) {
    for (var i = 0; i < n; i++) {
      var a = spreadUp
        ? -Math.PI / 2 + (Math.random() - 0.5) * 2.9
        : Math.random() * Math.PI * 2;
      var sp = speed * (0.55 + Math.random() * 0.9);
      sparks.push({
        x: x, y: y,
        vx: Math.cos(a) * sp,
        vy: Math.sin(a) * sp,
        t: 0,
        life: 380 + Math.random() * 360,
        w: Math.random() < 0.3 ? 2.6 : 1.3
      });
    }
  }

  function jagged(x, y, angle, len) {
    var segs = [[x, y]], cx = x, cy = y;
    var nx = Math.cos(angle), ny = Math.sin(angle);
    var px = -ny, py = nx;
    while (Math.hypot(cx - x, cy - y) < len) {
      var step = 8 + Math.random() * 12;
      var wob = (Math.random() - 0.5) * 22;
      cx += nx * step + px * wob;
      cy += ny * step + py * wob;
      segs.push([cx, cy]);
    }
    return segs;
  }

  // FIRE — current spreads in every direction
  function fire(x, y) {
    glows.push({ x: x, y: y, t: 0, life: 460, rad: 130 });
    ring(x, y, 0, 1.25);
    ring(x, y, 70, 0.7);

    for (var i = 0; i < 13; i++) {
      var a = (i / 13) * Math.PI * 2 + (Math.random() - 0.5) * 0.45;
      arcs.push({
        segs: jagged(x, y, a, 96 + Math.random() * 170),
        t: 0,
        delay: Math.random() * 110,
        life: 720 + Math.random() * 220
      });
    }
    spawnSparks(x, y, 32, 7.5, false);
    drop(x, y, null, 1);
    kick();
  }

  // DROP — current falls off the bottom edge
  function boltStart(x, y, len) {
    var segs = [], cx = x + (Math.random() - 0.5) * 16, cy = y;
    segs.push([cx, cy]);
    while (cy < y + len) {
      cx += (Math.random() - 0.5) * 24;
      cy += 7 + Math.random() * 13;
      segs.push([cx, cy]);
    }
    return segs;
  }

  function drop(x, y, rect, weight) {
    var baseY = rect ? rect.bottom - 3 : y + 6;
    var halfW = rect ? Math.min(rect.width * 0.38, 130) : 12;
    var from = rect ? rect.left + rect.width / 2 : x;
    var n = weight || 3;
    for (var i = 0; i < n; i++) {
      var len = (weight ? 90 : 110) + Math.random() * (weight ? 100 : 150);
      drops.push({
        segs: boltStart(from + (Math.random() - 0.5) * halfW, baseY, len),
        t: 0,
        delay: i * (weight ? 45 : 90),
        life: 820
      });
    }
  }

  // BRUSH — current whips 360° around the element
  function brush(rect) {
    var cx = rect.left + rect.width / 2;
    var cy = rect.top + rect.height / 2;
    var rx = Math.min(rect.width / 2 + 15, 150);
    var ry = Math.min(rect.height / 2 + 15, 64);
    var dir = Math.random() < 0.5 ? 1 : -1;
    var speed = 9.4 + Math.random() * 1.6;

    orbits.push({ cx: cx, cy: cy, rx: rx, ry: ry, t: 0, life: 900, a0: Math.random() * 6.283, dir: dir, speed: speed });
    orbits.push({ cx: cx, cy: cy, rx: rx * 0.9, ry: Math.max(10, ry * 0.72), t: 0, life: 840, a0: Math.random() * 6.283, dir: dir, speed: speed * 0.85 });

    glows.push({ x: cx, y: cy, t: 0, life: 380, rad: 80 });
    ring(cx, cy, 40, 1.1);
    spawnSparks(cx, cy, 10, 4, false);
    kick();
  }

  function burst(el, x, y) {
    var now = performance.now();
    if (now - last < 110) return;
    last = now;

    var rect = el.getBoundingClientRect();
    var mode = (el.getAttribute && el.getAttribute("data-spark")) || "drop";

    if (mode === "fire") {
      fire(x, y);
    } else if (mode === "brush") {
      brush(rect);
    } else {
      glows.push({ x: x, y: y, t: 0, life: 400, rad: 30 });
      ring(x, y, 0, 1);
      spawnSparks(x, y, 26, 5, true);
      drop(x, y, rect, 3);
      kick();
    }
    rim(el);
  }

  function rim(el) {
    if (!el || !el.animate) return;
    try {
      el.animate([
        { boxShadow: "0 0 0 0 rgba(255,214,120,0), 0 0 0 0 rgba(240,169,46,0)" },
        { boxShadow: "0 0 0 1.5px rgba(255,226,164,0.95), 0 0 26px 4px rgba(240,169,46,0.55)", offset: 0.18 },
        { boxShadow: "0 0 0 1px rgba(255,226,164,0.18), 0 0 18px 2px rgba(240,169,46,0.12)", offset: 0.55 },
        { boxShadow: "0 0 0 0 rgba(255,214,120,0), 0 0 0 0 rgba(240,169,46,0)" }
      ], { duration: 520, easing: "ease-out" });
    } catch (e) {}
  }

  function kick() {
    if (raf) return;
    prevTs = 0;
    raf = requestAnimationFrame(frame);
  }


  function glowLine(pts, head, width, rgb, alpha) {
    ctx.beginPath();
    ctx.moveTo(pts[0][0], pts[0][1]);
    for (var i = 1; i < head; i++) ctx.lineTo(pts[i][0], pts[i][1]);
    ctx.strokeStyle = "rgba(" + rgb + "," + alpha + ")";
    ctx.lineWidth = width;
    ctx.stroke();
  }

  function frame(ts) {
    var dt = prevTs ? Math.min(34, ts - prevTs) : 16;
    prevTs = ts;
    var k = dt / 16;
    ctx.clearRect(0, 0, innerWidth, innerHeight);
    ctx.lineCap = "round";
    ctx.lineJoin = "round";

    // origin flash
    for (var g = glows.length - 1; g >= 0; g--) {
      var gl = glows[g];
      gl.t += dt;
      var ga = 1 - gl.t / gl.life;
      if (ga <= 0) { glows.splice(g, 1); continue; }
      var rad = gl.rad + gl.t * 0.14;
      var grad = ctx.createRadialGradient(gl.x, gl.y, 0, gl.x, gl.y, rad);
      grad.addColorStop(0, "rgba(255,244,214," + (0.95 * ga).toFixed(3) + ")");
      grad.addColorStop(0.32, "rgba(" + AMBER + "," + (0.5 * ga).toFixed(3) + ")");
      grad.addColorStop(1, "rgba(" + AMBER + ",0)");
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.arc(gl.x, gl.y, rad, 0, Math.PI * 2);
      ctx.fill();
    }

    // shock ring
    for (var r = rings.length - 1; r >= 0; r--) {
      var rg = rings[r];
      if (rg.delay > 0) { rg.delay -= dt; continue; }
      rg.t += dt;
      var rp = rg.t / 540;
      if (rp >= 1) { rings.splice(r, 1); continue; }
      ctx.beginPath();
      ctx.arc(rg.x, rg.y, (8 + rp * 58) * rg.scale, 0, Math.PI * 2);
      ctx.strokeStyle = "rgba(" + AMBER + "," + (0.85 * (1 - rp)).toFixed(3) + ")";
      ctx.lineWidth = 2 - rp * 1.4;
      ctx.stroke();
    }

    // radial arcs (fire)
    for (var a = arcs.length - 1; a >= 0; a--) {
      var ar = arcs[a];
      if (ar.delay > 0) { ar.delay -= dt; continue; }
      ar.t += dt;
      var aq = ar.t / ar.life;
      if (aq >= 1) { arcs.splice(a, 1); continue; }
      var head = Math.max(2, Math.round(Math.pow(Math.min(1, aq * 2.7), 0.66) * ar.segs.length));
      var aal = Math.min(1, aq * 10) * (1 - Math.max(0, aq - 0.55) / 0.45);
      glowLine(ar.segs, head, 10, AMBER, (0.14 * aal).toFixed(3));
      glowLine(ar.segs, head, 2.8, AMBER, (0.95 * aal).toFixed(3));
      glowLine(ar.segs, head, 1, HOT, (0.85 * aal).toFixed(3));
      var at = ar.segs[Math.min(head, ar.segs.length - 1)];
      ctx.fillStyle = "rgba(255,250,232," + (0.9 * aal).toFixed(3) + ")";
      ctx.beginPath();
      ctx.arc(at[0], at[1], 1.9, 0, Math.PI * 2);
      ctx.fill();
    }

    // sparks
    for (var s = sparks.length - 1; s >= 0; s--) {
      var p = sparks[s];
      p.t += dt;
      if (p.t >= p.life) { sparks.splice(s, 1); continue; }
      var ox = p.x, oy = p.y;
      p.x += p.vx * k;
      p.y += p.vy * k;
      p.vy += 0.22 * k;
      p.vx *= 0.993;
      var pa = 1 - p.t / p.life;
      ctx.strokeStyle = "rgba(" + HOT + "," + (0.98 * pa).toFixed(3) + ")";
      ctx.lineWidth = p.w;
      ctx.beginPath();
      ctx.moveTo(ox, oy);
      ctx.lineTo(p.x, p.y);
      ctx.stroke();
      if (p.w > 2) {
        ctx.strokeStyle = "rgba(" + AMBER + "," + (0.3 * pa).toFixed(3) + ")";
        ctx.lineWidth = 7;
        ctx.stroke();
      }
    }

    // falling current
    for (var d = drops.length - 1; d >= 0; d--) {
      var dr = drops[d];
      dr.t += dt;
      var q = (dr.t - dr.delay) / dr.life;
      if (q >= 1) { drops.splice(d, 1); continue; }
      if (q <= 0) continue;
      var dhead = Math.max(2, Math.round(Math.pow(Math.min(1, q * 2.4), 0.68) * dr.segs.length));
      var dal = Math.min(1, q * 9) * (1 - Math.max(0, q - 0.55) / 0.45);

      glowLine(dr.segs, dhead, 12, AMBER, (0.16 * dal).toFixed(3));
      glowLine(dr.segs, dhead, 3.4, AMBER, (0.95 * dal).toFixed(3));
      glowLine(dr.segs, dhead, 1.1, HOT, (0.85 * dal).toFixed(3));

      var tip = dr.segs[Math.min(dhead, dr.segs.length - 1)];
      var hg = ctx.createRadialGradient(tip[0], tip[1], 0, tip[0], tip[1], 13);
      hg.addColorStop(0, "rgba(255,250,232," + (0.98 * dal).toFixed(3) + ")");
      hg.addColorStop(1, "rgba(" + AMBER + ",0)");
      ctx.fillStyle = hg;
      ctx.beginPath();
      ctx.arc(tip[0], tip[1], 13, 0, Math.PI * 2);
      ctx.fill();

      if (q > 0.88 && q < 0.995) {
        var sa = 0.9 * dal;
        ctx.strokeStyle = "rgba(" + HOT + "," + sa.toFixed(3) + ")";
        ctx.lineWidth = 1.4;
        ctx.beginPath();
        ctx.moveTo(tip[0] - 12, tip[1] - 2); ctx.lineTo(tip[0] - 4, tip[1] + 1);
        ctx.moveTo(tip[0] + 4, tip[1] + 1); ctx.lineTo(tip[0] + 12, tip[1] - 2);
        ctx.moveTo(tip[0] - 2, tip[1] + 3); ctx.lineTo(tip[0] - 4, tip[1] + 9);
        ctx.moveTo(tip[0] + 2, tip[1] + 3); ctx.lineTo(tip[0] + 4, tip[1] + 9);
        ctx.stroke();
        ctx.beginPath();
        ctx.arc(tip[0], tip[1] + 1, 6, 0, Math.PI * 2);
        ctx.strokeStyle = "rgba(" + AMBER + "," + (0.45 * dal).toFixed(3) + ")";
        ctx.lineWidth = 1.2;
        ctx.stroke();
      }
    }

    // orbiting current (brush)
    for (var o = orbits.length - 1; o >= 0; o--) {
      var ob = orbits[o];
      ob.t += dt;
      var oq = ob.t / ob.life;
      if (oq >= 1) { orbits.splice(o, 1); continue; }
      var oal = Math.min(1, oq * 12) * (1 - Math.max(0, oq - 0.62) / 0.38);
      var headA = ob.a0 + ob.dir * ob.speed * (ob.t / 1000);
      var trail = 2.1;
      var N = 26;
      var pts = [];
      for (var j = 0; j <= N; j++) {
        var f = j / N;
        var ang = headA - ob.dir * trail * (1 - f);
        var wob = (Math.random() - 0.5) * (4 + (1 - f) * 9);
        pts.push([
          ob.cx + Math.cos(ang) * ob.rx + wob,
          ob.cy + Math.sin(ang) * ob.ry + wob
        ]);
      }

      ctx.beginPath();
      ctx.moveTo(pts[0][0], pts[0][1]);
      for (var m = 1; m < pts.length; m++) ctx.lineTo(pts[m][0], pts[m][1]);
      ctx.strokeStyle = "rgba(" + AMBER + "," + (0.11 * oal).toFixed(3) + ")";
      ctx.lineWidth = 9;
      ctx.stroke();

      for (var seg = 1; seg < pts.length; seg++) {
        var sf = seg / N;
        var salpha = Math.pow(sf, 1.15) * 0.95 * oal;
        ctx.beginPath();
        ctx.moveTo(pts[seg - 1][0], pts[seg - 1][1]);
        ctx.lineTo(pts[seg][0], pts[seg][1]);
        ctx.strokeStyle = "rgba(" + AMBER + "," + (salpha * 0.95).toFixed(3) + ")";
        ctx.lineWidth = 1.7 + sf * 2.6;
        ctx.stroke();
        if (sf > 0.6) {
          ctx.strokeStyle = "rgba(" + HOT + "," + (salpha * 0.85).toFixed(3) + ")";
          ctx.lineWidth = 1;
          ctx.stroke();
        }
      }

      var hx = ob.cx + Math.cos(headA) * ob.rx;
      var hy = ob.cy + Math.sin(headA) * ob.ry;
      var og = ctx.createRadialGradient(hx, hy, 0, hx, hy, 15);
      og.addColorStop(0, "rgba(255,250,232," + (0.95 * oal).toFixed(3) + ")");
      og.addColorStop(1, "rgba(" + AMBER + ",0)");
      ctx.fillStyle = og;
      ctx.beginPath();
      ctx.arc(hx, hy, 15, 0, Math.PI * 2);
      ctx.fill();

      // crackle forks off the whip head
      for (var fk = 0; fk < 2; fk++) {
        var fa = headA + (Math.random() - 0.5) * 1.8;
        var fl = 9 + Math.random() * 18;
        ctx.beginPath();
        ctx.moveTo(hx, hy);
        ctx.lineTo(hx + Math.cos(fa) * fl * 0.55 + (Math.random() - 0.5) * 5, hy + Math.sin(fa) * fl * 0.55);
        ctx.lineTo(hx + Math.cos(fa) * fl, hy + Math.sin(fa) * fl);
        ctx.strokeStyle = "rgba(" + HOT + "," + (0.75 * oal).toFixed(3) + ")";
        ctx.lineWidth = 1;
        ctx.stroke();
      }

      // shed sparks off the whip head
      if (Math.random() < 0.55) {
        var tmag = 0.6 + Math.random() * 2.2;
        sparks.push({
          x: hx, y: hy,
          vx: (-Math.sin(headA) * ob.rx) / 60 * ob.dir * tmag + (Math.random() - 0.5) * 1.4,
          vy: (Math.cos(headA) * ob.ry) / 60 * ob.dir * tmag + (Math.random() - 0.5) * 1.4 - 0.5,
          t: 0,
          life: 240 + Math.random() * 260,
          w: Math.random() < 0.3 ? 2 : 1.1
        });
      }
    }

    if (sparks.length || drops.length || rings.length || glows.length || arcs.length || orbits.length) {
      raf = requestAnimationFrame(frame);
    } else {
      raf = null;
      ctx.clearRect(0, 0, innerWidth, innerHeight);
    }
  }

  document.addEventListener("click", function (e) {
    var el = e.target && e.target.closest
      ? e.target.closest("button, a, [role='button'], .qrow, .chip, .traps tbody tr")
      : null;
    if (!el) return;

    var rect = el.getBoundingClientRect();
    var x = e.clientX || rect.left + rect.width / 2;
    var y = e.clientY || rect.top + rect.height / 2;
    burst(el, x, y);

    if (el.tagName !== "A" || el.target) return;
    var href = el.getAttribute("href") || "";

    // let the spark land before the page moves
    if (/^\/console(\.html)?(\?|$)/.test(href)) {
      e.preventDefault();
      window.setTimeout(function () { location.href = href; }, 200);
    } else if (href.charAt(0) === "#" && href.length > 1) {
      e.preventDefault();
      window.setTimeout(function () { location.hash = href; }, 420);
    }
  }, true);
})();
