/* ============================================================
   星空 · 粒子层（可调速 / 可调数量 / 可关连线）
   用法：Stars.init(canvas, {count:110, speed:1, link:true})
        Stars.set({speed:2})   // 运行时改参数
   ============================================================ */
(function () {
  var STARS = null;

  function init(canvas, opts) {
    var ctx = canvas.getContext('2d');
    var W = 1920, H = 1080;
    canvas.width = W; canvas.height = H;
    var o = STARS = {
      ctx: ctx, W: W, H: H, canvas: canvas,
      count: 110, speed: 1, link: true, linkDist: 168, size: 1.5,
      glow: true, meteor: true,
      ps: [], meteors: [], last: 0, t: 0
    };
    apply(opts || {});
    build();
    if (!STARS.raf) loop(performance.now());
  }

  function apply(o) {
    if (!STARS) return;
    for (var k in o) {
      if (o[k] === undefined || o[k] === null) continue;
      if (k === 'count') { STARS.count = Math.max(0, Math.min(600, +o[k])); build(); }
      else if (k in STARS) STARS[k] = o[k];
    }
  }

  function rnd(a, b) { return a + Math.random() * (b - a); }

  function build() {
    if (!STARS) return;
    var n = STARS.count, ps = [];
    for (var i = 0; i < n; i++) {
      var depth = rnd(0.35, 1);                 // 近大远小 -> 视差
      ps.push({
        x: rnd(0, STARS.W), y: rnd(0, STARS.H),
        vx: rnd(-0.22, 0.22) * depth, vy: rnd(-0.16, 0.26) * depth,
        r: rnd(0.7, 1.9) * depth + 0.35,
        a: rnd(0.25, 0.85), tw: rnd(0.004, 0.018), ph: rnd(0, 6.28)
      });
    }
    STARS.ps = ps;
  }

  function loop(now) {
    STARS.raf = requestAnimationFrame(loop);
    var S = STARS, dt = Math.min(60, now - (S.last || now)); S.last = now;
    var k = S.speed * dt / 16.67;
    S.t += dt;

    var ctx = S.ctx, W = S.W, H = S.H;
    ctx.clearRect(0, 0, W, H);

    // 星链连线
    if (S.link) {
      var ps = S.ps, n = ps.length, lim = S.linkDist, lim2 = lim * lim;
      ctx.lineWidth = 0.6;
      for (var i = 0; i < n; i++) {
        var a = ps[i];
        for (var j = i + 1; j < n; j++) {
          var b = ps[j], dx = a.x - b.x, dy = a.y - b.y, d2 = dx * dx + dy * dy;
          if (d2 < lim2) {
            var al = (1 - d2 / lim2) * 0.16;
            ctx.strokeStyle = 'rgba(96,200,255,' + al.toFixed(3) + ')';
            ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke();
          }
        }
      }
    }

    // 星点
    for (var i2 = 0; i2 < S.ps.length; i2++) {
      var p = S.ps[i2];
      p.x += p.vx * k; p.y += p.vy * k; p.ph += p.tw * k;
      if (p.x < -8) p.x = W + 8; if (p.x > W + 8) p.x = -8;
      if (p.y < -8) p.y = H + 8; if (p.y > H + 8) p.y = -8;
      var al2 = p.a * (0.62 + 0.38 * Math.sin(p.ph));
      if (S.glow) {
        ctx.beginPath();
        ctx.arc(p.x, p.y, p.r * 2.6, 0, 6.2832);
        ctx.fillStyle = 'rgba(110,210,255,' + (al2 * 0.10).toFixed(3) + ')';
        ctx.fill();
      }
      ctx.beginPath();
      ctx.arc(p.x, p.y, p.r, 0, 6.2832);
      ctx.fillStyle = 'rgba(196,238,255,' + al2.toFixed(3) + ')';
      ctx.fill();
    }

    // 流星
    if (S.meteor) {
      if (!S.meteors.length && Math.random() < 0.0035) {
        S.meteors.push({ x: rnd(0, W * 0.8), y: rnd(-40, H * 0.4), vx: rnd(2.6, 5.2), vy: rnd(1.1, 2.2), life: 1 });
      }
      for (var m = S.meteors.length - 1; m >= 0; m--) {
        var t = S.meteors[m];
        t.x += t.vx * k; t.y += t.vy * k; t.life -= 0.006 * k;
        if (t.life <= 0 || t.x > W + 120 || t.y > H + 120) { S.meteors.splice(m, 1); continue; }
        var g = ctx.createLinearGradient(t.x, t.y, t.x - t.vx * 26, t.y - t.vy * 26);
        g.addColorStop(0, 'rgba(190,240,255,' + (0.55 * t.life).toFixed(3) + ')');
        g.addColorStop(1, 'rgba(190,240,255,0)');
        ctx.strokeStyle = g; ctx.lineWidth = 1.4;
        ctx.beginPath(); ctx.moveTo(t.x, t.y); ctx.lineTo(t.x - t.vx * 26, t.y - t.vy * 26); ctx.stroke();
      }
    }
  }

  window.Stars = { init: init, set: apply, rebuild: build };
})();
