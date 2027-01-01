'use strict';
// Jef's face: every expression is a set of numbers, so any two moods blend, at any strength, with small variations.
window.JefFace = (() => {
  // ew/eh eye size, lid = upper lid, sq = smiling lower lid, tilt = lid slant (+ angry, - sad), wink = right eye closed,
  // bh/ba brow height and slant, ca = brow asymmetry, mw mouth width, mc curve, mo open, mr round, ms smirk, wv wavy
  const BASE = { ew: 1, eh: 1, lid: 0, sq: 0, tilt: 0, wink: 0, asym: 0, bh: 0, ba: 0, ca: 0, bv: 0.5, mw: 1, mc: 0.25, mo: 0, mr: 0, ms: 0, wv: 0, blush: 0, tear: 0, sweat: 0, spark: 0, heart: 0, zzz: 0, ques: 0, lx: 0, ly: 0 };
  const M = {
    neutraal: {}, blij: { sq: .45, mc: .8, blush: .25 }, heelblij: { sq: .65, mc: 1, mo: .55, mw: 1.15, blush: .4 }, lachen: { sq: .95, mc: 1, mo: .85, mw: 1.2, bh: .3 },
    trots: { lid: .3, mc: .7, bh: .35, ly: -.3, spark: .3 }, verliefd: { heart: 1, mc: .8, blush: .8 }, dankbaar: { sq: .6, mc: .6, ba: -.3, blush: .4 }, schattig: { ew: 1.15, eh: 1.15, mc: .6, mw: .7, blush: .7, spark: .6 },
    enthousiast: { ew: 1.1, eh: 1.2, mc: .9, mo: .6, bh: .6, spark: 1 }, verrast: { ew: 1.05, eh: 1.3, bh: .9, mo: .7, mr: 1, mw: .7 }, geschokt: { ew: 1.15, eh: 1.35, bh: 1, mo: 1, mr: .7, mc: -.3, sweat: .5 },
    verdrietig: { lid: .3, tilt: -.7, mc: -.7, ba: -.8, ly: .4 }, huilen: { lid: .4, tilt: -.8, mc: -.9, mo: .45, ba: -1, tear: 1 }, teleurgesteld: { lid: .45, mc: -.45, ly: .5, ba: -.4 }, medelevend: { lid: .2, tilt: -.45, mc: .15, ba: -.7 },
    boos: { lid: .3, tilt: .85, mc: -.5, ba: 1, bv: 1, bh: -.4 }, geirriteerd: { lid: .45, tilt: .35, mc: -.2, ba: .5, ms: -.5, bv: 1 }, bang: { ew: .85, eh: 1.15, mc: -.5, mo: .35, wv: .7, ba: -.9, bh: .7, sweat: .8 }, nerveus: { mc: -.1, wv: 1, ba: -.5, sweat: 1, lx: .4 },
    verlegen: { lid: .2, mc: .35, mw: .55, blush: 1, ly: .6, lx: -.5 }, denken: { lid: .25, ca: .8, bh: .4, mc: 0, ms: .7, mw: .6, ly: -.8, lx: .6, bv: 1 }, verward: { asym: .35, ca: 1, wv: .6, mc: -.1, ques: 1, bv: 1 }, nieuwsgierig: { eh: 1.12, ca: .7, bh: .4, mc: .25, mo: .15, mr: .8, mw: .6, bv: 1 },
    ondeugend: { lid: .35, tilt: .4, mc: .6, ms: 1, ca: -.6, bv: 1 }, knipoog: { wink: 1, mc: .8, ms: .4, blush: .2 }, sceptisch: { lid: .4, ca: 1, mc: -.1, ms: -.8, bv: 1 }, serieus: { lid: .15, mc: 0, mw: .8, bh: -.2, bv: 1 },
    cool: { lid: .5, mc: .45, ms: .8 }, moe: { lid: .6, mc: -.25, mo: 0, ly: .3 }, slaperig: { lid: .85, mc: .05, mo: .25, mr: 1, mw: .45, zzz: 1 }, saai: { lid: .5, mc: 0, ly: -.2, lx: -.6, mw: .7 },
    luistert: { ew: 1.06, eh: 1.14, bh: .3, mc: .35, mw: .8 }, opgelucht: { sq: .5, mc: .5, mo: .2, ba: -.4 },
  };
  const names = Object.keys(M);
  const rnd = (a) => (Math.random() - 0.5) * a;
  const pick = () => names[Math.floor(Math.random() * names.length)];
  // Mix up to two moods; the jitter makes each appearance slightly different.
  function mood(a, b, strength) {
    const A = { ...BASE, ...(M[a] || {}) }, B = b && M[b] ? { ...BASE, ...M[b] } : A, k = strength === undefined ? 0.85 + Math.random() * 0.3 : strength, out = {};
    for (const n in BASE) out[n] = BASE[n] + ((A[n] * (B === A ? 1 : 0.65) + B[n] * (B === A ? 0 : 0.35)) - BASE[n]) * k;
    out.mc += rnd(0.12); out.mw += rnd(0.1); out.eh += rnd(0.06); out.lx += rnd(0.15); out.bh += rnd(0.15);
    return out;
  }
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  function heart(g, x, y, s) {
    g.beginPath(); g.moveTo(x, y + s * 0.8);
    g.bezierCurveTo(x - s * 1.5, y - s * 0.2, x - s * 0.7, y - s * 1.2, x, y - s * 0.35);
    g.bezierCurveTo(x + s * 0.7, y - s * 1.2, x + s * 1.5, y - s * 0.2, x, y + s * 0.8); g.fill();
  }
  const WHITE = '#e8f1f5';
  function draw(g, W, H, p, o) {   // o: {blink 0..1, talk 0..1, t seconds, bg}
    const INK = o.ink || WHITE, u = Math.min(W / 100, H / 76), cx = W / 2, cy = H / 2, bg = o.bg || '#000';
    g.lineCap = 'round'; g.lineJoin = 'round';
    for (const s of [-1, 1]) {
      const closed = Math.max(o.blink, s === 1 ? clamp(p.wink, 0, 1) : 0);
      const ew = 17 * u * p.ew, eh = Math.max(2.4 * u, 26 * u * p.eh * (1 + s * p.asym * 0.35) * (1 - closed));
      const x = cx + s * 22 * u + p.lx * 6 * u, y = cy - 6 * u + p.ly * 6 * u;
      if (p.heart > 0.5) { g.fillStyle = '#ff6b81'; heart(g, x, y, 10 * u * (1 + 0.06 * Math.sin(o.t * 6)) * (1 - closed * 0.9)); }
      else {
        g.fillStyle = INK; g.beginPath(); g.roundRect(x - ew / 2, y - eh / 2, ew, eh, Math.min(ew, eh) / 2); g.fill();
        g.fillStyle = bg;
        const lid = clamp(p.lid, 0, 0.9), slant = p.tilt * eh * 0.32 * s;    // + slant: inner corner lower (angry)
        if (lid > 0.02 || Math.abs(p.tilt) > 0.05) {
          const base = y - eh / 2 + eh * lid + Math.abs(slant) * 0.6;
          g.beginPath(); g.moveTo(x - ew, y - eh); g.lineTo(x + ew, y - eh); g.lineTo(x + ew / 2 + u, base - slant); g.lineTo(x - ew / 2 - u, base + slant); g.fill();
        }
        if (p.sq > 0.05) { g.beginPath(); g.ellipse(x, y + eh / 2 + ew * 0.62 - eh * 0.55 * clamp(p.sq, 0, 1), ew * 0.85, ew * 0.66, 0, 0, Math.PI * 2); g.fill(); }
        if (p.spark > 0.2 && closed < 0.5) { g.beginPath(); g.arc(x + ew * 0.18, y - eh * 0.2, 2.4 * u * clamp(p.spark, 0, 1), 0, Math.PI * 2); g.arc(x - ew * 0.15, y + eh * 0.14, 1.1 * u * clamp(p.spark, 0, 1), 0, Math.PI * 2); g.fill(); }
      }
      const show = clamp(Math.max(p.bv, Math.abs(p.ba), Math.abs(p.bh)), 0, 1);
      if (show > 0.15) {
        const by = cy - 25 * u - p.bh * 4 * u - (s === -1 ? p.ca : -p.ca * 0.3) * 4 * u, dy = p.ba * 3.6 * u;
        g.globalAlpha = show; g.strokeStyle = INK; g.lineWidth = 2.4 * u; g.beginPath();
        g.moveTo(x - s * 7 * u, by + dy); g.quadraticCurveTo(x, by - 1.5 * u, x + s * 7 * u, by - dy * 0.6); g.stroke(); g.globalAlpha = 1;
      }
      if (p.blush > 0.05) { g.globalAlpha = clamp(p.blush, 0, 1) * 0.55; g.fillStyle = '#ff7a8a'; g.beginPath(); g.ellipse(cx + s * 33 * u, cy + 11 * u, 6 * u, 3 * u, 0, 0, Math.PI * 2); g.fill(); g.globalAlpha = 1; }
      if (p.tear > 0.2) { const f = (o.t * 0.7 + (s > 0 ? 0.5 : 0)) % 1; g.fillStyle = '#6ec6ff'; g.globalAlpha = 1 - f; g.beginPath(); g.ellipse(x + s * 6 * u, cy + 6 * u + f * 18 * u, 2 * u, 3 * u, 0, 0, Math.PI * 2); g.fill(); g.globalAlpha = 1; }
    }
    // mouth
    const talk = clamp(o.talk || 0, 0, 1);
    const open = clamp(p.mo + talk * 0.75, 0, 1.1), mw = 24 * u * p.mw * (1 - talk * 0.12), mx = cx + p.ms * 3 * u, my = cy + 19 * u;
    const lift = p.mc * 7 * u, skew = p.ms * 4 * u;
    g.strokeStyle = INK; g.fillStyle = INK; g.lineWidth = 2.8 * u;
    if (open > 0.16) {
      const h = open * 14 * u, round = clamp(p.mr, 0, 1);
      g.beginPath();
      if (round > 0.5) g.ellipse(mx, my + h * 0.15, mw * 0.32 + h * 0.15, h * 0.62 + u, 0, 0, Math.PI * 2);
      else { g.moveTo(mx - mw / 2, my - lift * 0.5 - skew * 0.5); g.quadraticCurveTo(mx, my + lift * 0.45, mx + mw / 2, my - lift * 0.5 + skew * -0.5); g.quadraticCurveTo(mx, my + lift + h * 1.5, mx - mw / 2, my - lift * 0.5 - skew * 0.5); }
      g.fill();
    } else {
      g.beginPath();
      if (p.wv > 0.3) { for (let i = 0; i <= 24; i++) { const k = i / 24, x = mx - mw / 2 + mw * k, y = my + Math.sin(k * Math.PI * 5 + o.t * 7) * 1.6 * u * p.wv; i ? g.lineTo(x, y) : g.moveTo(x, y); } }
      else { g.moveTo(mx - mw / 2, my - lift * 0.5 + skew * 0.5); g.quadraticCurveTo(mx, my + lift, mx + mw / 2, my - lift * 0.5 - skew); }
      g.stroke();
    }
    // extras
    if (p.sweat > 0.3) { const f = (o.t * 0.4) % 1; g.fillStyle = '#6ec6ff'; g.globalAlpha = 0.9 - f * 0.6; g.beginPath(); g.ellipse(cx + 38 * u, cy - 20 * u + f * 8 * u, 2 * u, 3.2 * u, 0, 0, Math.PI * 2); g.fill(); g.globalAlpha = 1; }
    g.fillStyle = INK; g.font = `700 ${9 * u}px system-ui`; g.textAlign = 'center';
    if (p.ques > 0.5) g.fillText('?', cx + 38 * u, cy - 24 * u + Math.sin(o.t * 3) * u);
    if (p.zzz > 0.5) for (let i = 0; i < 3; i++) { const f = (o.t * 0.35 + i / 3) % 1; g.globalAlpha = 1 - f; g.font = `700 ${(5 + f * 7) * u}px system-ui`; g.fillText('z', cx + 32 * u + f * 12 * u, cy - 14 * u - f * 20 * u); g.globalAlpha = 1; }
  }
  // A living face on a canvas. step(dt) blends towards the current mood.
  // opts.eco: for a slow phone that also has to listen. Draws 30 times a second while something moves, not at all while nothing does, and at most 1.5 pixels per point.
  function create(canvas, opts = {}) {
    const g = canvas.getContext('2d'), f = { cur: mood('blij'), goal: mood('blij'), look: null, talk: 0, name: 'blij' };
    let t = 0, last = 0, blink = 0, nextBlink = 2, still = false, ink = '', timer = 0, fast = 0;
    const next = () => { if (opts.eco) timer = setTimeout(() => { timer = 0; requestAnimationFrame(frame); }, still ? 90 : t < fast ? 0 : 24); else requestAnimationFrame(frame); };
    // Wide awake at once: big eyes and brows up in the very next picture, then on to the new mood.
    f.perk = (a) => { f.set(a); Object.assign(f.cur, { eh: 1.45, ew: 1.12, lid: 0, tilt: 0, wink: 0, bh: 1.1, bv: 1, sq: 0, zzz: 0, ly: -0.15 }); blink = 0; still = false; fast = performance.now() / 1000 + 0.6; nextBlink = fast + 1; if (timer) { clearTimeout(timer); timer = 0; requestAnimationFrame(frame); } };
    f.set = (a, b) => { f.name = a; f.goal = mood(a, b); };
    function frame(ms) {
      if (!canvas.isConnected) return;
      const dt = Math.min(opts.eco ? 0.1 : 0.05, ms / 1000 - last); last = ms / 1000; t = last;
      const d = Math.min(opts.eco ? 1.5 : 9, window.devicePixelRatio || 1), W = canvas.clientWidth, H = canvas.clientHeight;
      if (W && H) {
        if (canvas.width !== Math.round(W * d) || canvas.height !== Math.round(H * d)) { canvas.width = Math.round(W * d); canvas.height = Math.round(H * d); still = false; }
        if (t > nextBlink) { blink = 1; nextBlink = t + 2 + Math.random() * 4; }
        blink = Math.max(0, blink - dt * 7);
        const k = Math.min(1, dt * 8), was = still; let far = 0;
        for (const n in f.cur) { let to = f.goal[n]; if (f.look && (n === 'lx' || n === 'ly')) to = f.look[n] + f.goal[n] * 0.4; far = Math.max(far, Math.abs(to - f.cur[n])); f.cur[n] += (to - f.cur[n]) * k; }
        if (opts.tick) opts.tick(f, t);
        if (f.hidden) { still = false; return next(); }   // covered: nothing to draw
        const same = f.ink === ink; ink = f.ink;
        const c = f.cur; still = !!opts.eco && same && far < 0.02 && !blink && f.talk < 0.02 && !(c.heart > 0.5 || c.tear > 0.2 || c.sweat > 0.3 || c.wv > 0.3 || c.ques > 0.5 || c.zzz > 0.5);
        if (still && was) return next();   // the same picture as before
        g.setTransform(d, 0, 0, d, 0, 0); g.clearRect(0, 0, W, H); g.fillStyle = opts.bg || '#000'; g.fillRect(0, 0, W, H);
        draw(g, W, H, f.cur, { blink: Math.sin(blink * Math.PI), talk: f.talk, t, bg: opts.bg, ink });
      }
      next();
    }
    requestAnimationFrame(frame);
    return f;
  }
  return { create, draw, mood, pick, names };
})();
