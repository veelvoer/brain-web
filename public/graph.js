'use strict';
// 2D note graph on a canvas: fixed folder layout, folder "bubbles" when far out, notes and names when you zoom in.
// Everything that moves is eased (camera, hover, fades, filters). Colors come from CSS tokens, so dark and light both work.
(function () {
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const lerp = (a, b, t) => a + (b - a) * t;
  const sstep = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
  const easeIO = (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
  const easeBack = (t) => { const c1 = 1.4, c3 = c1 + 1, u = t - 1; return 1 + c3 * u * u * u + c1 * u * u; };

  function mount(host, opts) {
    const { edges, current, label, onOpen } = opts;
    const onChange = typeof opts.onChange === 'function' ? opts.onChange : null;
    const GC = window.GraphColors || {};
    // Same layout every time: fixed node order and a seeded random generator.
    const nodes = [...opts.nodes].sort((a, b) => (a.p < b.p ? -1 : a.p > b.p ? 1 : 0));
    const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
    const touchDevice = GC.isTouch ? GC.isTouch() : ('ontouchstart' in window);
    const canvas = document.createElement('canvas');
    canvas.className = 'graph-canvas';
    canvas.tabIndex = 0;
    canvas.setAttribute('role', 'application');
    const A11Y = 'Notes graph. Tab moves between notes, Enter opens the note, arrow keys move the map, plus and minus zoom.';
    canvas.setAttribute('aria-label', A11Y);
    canvas.style.outline = 'none';
    host.appendChild(canvas);
    const ctx = canvas.getContext('2d');
    const probe = document.createElement('span');
    probe.hidden = true;
    host.appendChild(probe);
    const color = (v) => { probe.style.color = `var(${v})`; return getComputedStyle(probe).color; };
    let C = {}, dark = true;

    // ---------- data ----------
    const idx = new Map();
    const N = nodes.map((n, i) => {
      const o = { id: n.p, label: label(n.p), x: 0, y: 0, hx: 0, hy: 0, svx: 0, svy: 0, deg: 0, fixed: false, back: false,
        hv: 0, vis: 1, visT: 1, ds: 0, dsT: 0, dh: 0, dhT: 0, la: 0, laT: 0, ent: 0, delay: 0, match: true, al: 1, i,
        sx: 0, sy: 0, sr: 0, on: false, nb: [] };
      o.low = (o.label + ' ' + n.p).toLowerCase();
      idx.set(n.p, o);
      return o;
    });
    const L = [];
    for (const [a, b] of edges) {
      const s = idx.get(a), t = idx.get(b);
      if (s && t && s !== t) { const e = { s, t, h: 0, hT: 0, x: s.ci !== t.ci }; L.push(e); s.deg++; t.deg++; s.nb.push(t); t.nb.push(s); }
    }
    for (const n of N) n.r = 4 + Math.min(8, Math.sqrt(n.deg) * 2.2);
    // Importance 0..1 (most linked = 1): decides which names appear first when zooming in.
    {
      const byImp = [...N].sort((a, b) => b.deg - a.deg || (a.id < b.id ? -1 : 1));
      byImp.forEach((n, i) => { n.imp = N.length > 1 ? 1 - i / (N.length - 1) : 1; });
    }

    // Folders are clusters: each one gets a color, a bubble and a name.
    const topOf = (p) => (p.includes('/') ? p.slice(0, p.lastIndexOf('/')) : '');
    const dirs = [...new Set(N.map((n) => topOf(n.id)))];
    const dirIdx = new Map(dirs.map((c, i) => [c, i]));
    const areaOf = (p) => (GC.area ? GC.area(p).key : (p.includes('/') ? p.split('/')[0] : ''));
    const folderColor = (d) => (GC.folderColor ? GC.folderColor(d) : '#7aa2f7');
    for (const n of N) { n.ci = dirIdx.get(topOf(n.id)); n.c = folderColor(topOf(n.id)); n.area = areaOf(n.id); }
    for (const e of L) e.x = e.s.area !== e.t.area;   // links between areas are drawn much fainter (set here because the area is only known now)
    if (GC.legend) { try { GC.legend(host, N.map((n) => n.id)); } catch { /* legend is optional */ } }
    const tidy = (x) => x.replace(/^\d+_/, '').replace(/^_+/, '').replace(/_/g, ' ').trim();
    const lastName = (dir) => tidy(dir.split('/').pop());
    const dupes = new Set(dirs.filter((c, i) => c && dirs.some((d, j) => j !== i && d && lastName(d) === lastName(c))).map(lastName));
    const clusterName = (dir) => {
      if (!dir) return 'Start';
      const parts = dir.split('/');
      return dupes.has(lastName(dir)) && parts.length > 1 ? tidy(parts[parts.length - 2]) + ' / ' + lastName(dir) : lastName(dir);
    };
    const CL = dirs.map((d, ci) => ({ ci, dir: d, name: clusterName(d), ms: N.filter((n) => n.ci === ci), col: folderColor(d), area: areaOf(d ? d + '/x' : 'x'),
      cx: 0, cy: 0, R: 0, topY: 0, al: 1, ent: 0, delay: 0, cm: 1, cmT: 1, lm: 1, fa: 1, faT: 1, order: 0, on: false }));
    const clusterOrder = [...CL.keys()].sort((a, b) => CL[b].ms.length - CL[a].ms.length);

    // ---------- state ----------
    const KMIN = 0.05, KMAX = 8;
    const clampK = (k) => clamp(k, KMIN, KMAX);
    let W = 0, H = 0, dpr = 1, hover = null, cur = current, sel = null, kb = null, raf = 0, dirty = true, laidOut = false, touched = false, fitK = 1, lastTs = 0;
    let labelMode = 'auto', linksVisible = true, linkA = 1, highlightMode = 'neighbors', hlNode = null, hlSet = null, hlAmt = 0;
    let spot = null, filter = null, search = '', needMore = false, lastSig = '', destroyed = false;
    let entStart = 0, pulseUntil = 0, mmA = 0, mmRect = null;
    const view = { x: 0, y: 0, k: 1 };
    let goal = null;       // exponential ease: { k, x, y, anchor } (wheel zoom, keys)
    let tween = null;      // timed fly-to: { t0, dur, k0, x0, y0, k1, x1, y1 }
    let inertia = null;    // { vx, vy } in px per second after a flick
    let bbox = { x0: 0, x1: 0, y0: 0, y1: 0 };
    let labelBoxes = [];

    // ---------- colors ----------
    const rgbCache = new Map();
    function toRGB(str) {
      let v = rgbCache.get(str);
      if (v) return v;
      ctx.fillStyle = '#000'; ctx.fillStyle = str;
      const s = ctx.fillStyle;
      if (s[0] === '#') v = [parseInt(s.slice(1, 3), 16), parseInt(s.slice(3, 5), 16), parseInt(s.slice(5, 7), 16)];
      else { const m = s.match(/[\d.]+/g) || [0, 0, 0]; v = [+m[0], +m[1], +m[2]]; }
      rgbCache.set(str, v);
      return v;
    }
    const shade = (str, f) => { const [r, g, b] = toRGB(str); return `rgb(${Math.round(r * f)}, ${Math.round(g * f)}, ${Math.round(b * f)})`; };
    function readColors() {
      C = { text: color('--text'), muted: color('--muted'), accent: color('--accent'), line: color('--line'), bg: color('--bg'), font: getComputedStyle(host).fontFamily };
      const [r, g, b] = toRGB(C.bg);
      dark = (0.2126 * r + 0.7152 * g + 0.0722 * b) < 128;
      for (const n of N) n.cd = dark ? n.c : shade(n.c, 0.82);
      for (const c of CL) { c.cd = dark ? c.col : shade(c.col, 0.82); c.ct = dark ? c.col : shade(c.col, 0.62); }
      for (const k of Object.keys(unit)) delete unit[k];
      wrapCache.clear(); sprites.clear();
    }
    const unit = {}, wrapCache = new Map(), sprites = new Map();

    // ---------- layout (unchanged idea: round folder groups packed in rows) ----------
    const pads = () => (GC.pads ? GC.pads(W) : { top: 30, bottom: 30, nav: false });
    function layoutFixed() {
      const SP = 104, GAP = 70;
      const groups = CL.map((c) => ({ ci: c.ci, c: c.dir, items: [...c.ms].sort((a, b) => b.deg - a.deg || (a.id < b.id ? -1 : 1)) }));
      for (const g of groups) {
        g.items.forEach((n, i) => { const rr = SP * Math.sqrt(i), a = i * 2.399963; n.x = Math.cos(a) * rr; n.y = Math.sin(a) * rr; });
        g.R = SP * Math.sqrt(Math.max(1, g.items.length - 0.5)) * 0.8 + 45;
      }
      const areaRank = (c) => { const k = areaOf(c ? c + '/x' : 'x'); return k === '' ? -1 : parseInt(k, 10) || 99; };
      groups.sort((a, b) => areaRank(a.c) - areaRank(b.c) || b.items.length - a.items.length || (a.c < b.c ? -1 : 1));
      groups.forEach((g, i) => { CL[g.ci].order = i; });
      const area = groups.reduce((t, g) => t + (2 * g.R + GAP) * (2 * g.R + GAP), 0);
      const aspect = Math.min(2, Math.max(0.45, W / Math.max(1, H)));
      const rowW = Math.max(520, Math.sqrt(area * aspect) * 1.25);
      const rows = []; let row = { gs: [], w: 0, h: 0 };
      for (const g of groups) {
        const w = Math.max(2 * g.R + GAP, 210);
        if (row.gs.length && row.w + w > rowW) { rows.push(row); row = { gs: [], w: 0, h: 0 }; }
        row.gs.push(g); row.w += w; row.h = Math.max(row.h, 2 * g.R + GAP);
      }
      rows.push(row);
      let y = 0;
      for (const r of rows) {
        let x = -r.w / 2;
        for (const g of r.gs) {
          const cx = x + Math.max(2 * g.R + GAP, 210) / 2, cy = y + r.h / 2;
          CL[g.ci].gx = cx; CL[g.ci].gy = cy;
          for (const n of g.items) { n.x += cx; n.y += cy; }
          x += Math.max(2 * g.R + GAP, 210);
        }
        y += r.h;
      }
      let sx = 0, sy = 0; for (const n of N) { sx += n.x; sy += n.y; }
      sx /= N.length; sy /= N.length;
      for (const n of N) { n.x -= sx; n.y -= sy; n.hx = n.x; n.hy = n.y; }   // home position: a dragged note springs back here
      // Bubble geometry from the home positions.
      for (const c of CL) {
        if (!c.ms.length) continue;
        let top = 1e9;
        for (const n of c.ms) top = Math.min(top, n.hy);
        c.cx = c.gx - sx; c.cy = c.gy - sy; c.topY = top;   // the bubble is centered on its group
        let R = 0; for (const n of c.ms) R = Math.max(R, Math.hypot(n.hx - c.cx, n.hy - c.cy) + n.r);
        c.R = R + 16;
      }
      // Entrance order: folders appear one after another (biggest first), 600 ms in total.
      const nc = Math.max(1, clusterOrder.length - 1);
      clusterOrder.forEach((ci, rank) => { CL[ci].delay = (rank / nc) * 230; CL[ci].ms.forEach((n, i) => { n.delay = CL[ci].delay + Math.min(50, i * 5); }); });
      reading = [...N].sort((a, b) => CL[a.ci].order - CL[b.ci].order || b.deg - a.deg || (a.id < b.id ? -1 : 1));
    }
    let reading = [];

    const toScreen = (n) => ({ x: W / 2 + view.x + n.x * view.k, y: H / 2 + view.y + n.y * view.k });
    const rScale = () => clamp(Math.pow(view.k, 0.7), 0.45, 3.2);
    const baseR = (n) => n.r * rScale();

    function clampView() {
      const m = Math.min(70, W * 0.2, H * 0.2), k = view.k;
      const sx0 = W / 2 + view.x + bbox.x0 * k, sx1 = W / 2 + view.x + bbox.x1 * k;
      const sy0 = H / 2 + view.y + bbox.y0 * k, sy1 = H / 2 + view.y + bbox.y1 * k;
      if (sx1 < m) view.x += m - sx1; else if (sx0 > W - m) view.x -= sx0 - (W - m);
      if (sy1 < m) view.y += m - sy1; else if (sy0 > H - m) view.y -= sy0 - (H - m);
    }

    function resize() {
      const r = host.getBoundingClientRect();
      dpr = window.devicePixelRatio || 1;
      const nw = Math.max(1, r.width), nh = Math.max(1, r.height);
      if (laidOut && touched && W) { view.x += 0; }   // the center stays where it is
      W = nw; H = nh;
      canvas.width = Math.round(W * dpr); canvas.height = Math.round(H * dpr);
      canvas.style.width = W + 'px'; canvas.style.height = H + 'px';
      if (laidOut) { fitK = fitTarget().k; if (!touched) fit(false); }
      dirty = true; kick();
    }
    const ro = new ResizeObserver(resize);
    ro.observe(host);

    // ---------- camera ----------
    function fitTarget() {
      const p = pads();
      const w = Math.max(60, bbox.x1 - bbox.x0) + 260, h = Math.max(60, bbox.y1 - bbox.y0) + 120;
      const k = clamp(Math.min((W - (p.left || 0)) / w, (H - p.bottom - p.top) / h), KMIN, 2);
      return { k, x: -((bbox.x0 + bbox.x1) / 2) * k + (p.left || 0) / 2, y: -((bbox.y0 + bbox.y1) / 2) * k + (p.top - p.bottom) / 2 };
    }
    // Fly the camera to a view {k, x, y}: eased in and out. Pans at a constant on-screen speed while zooming, like a map app.
    function flyTo(t, dur) {
      inertia = null; goal = null; touched = true;
      const k1 = clampK(t.k);
      const d = Math.hypot(t.x / k1 - view.x / view.k, t.y / k1 - view.y / view.k) * Math.min(k1, view.k);
      if (dur === undefined) dur = clamp(380 + Math.abs(Math.log(k1 / view.k)) * 200 + Math.min(500, d * 0.35), 380, 1100);
      if (reduce || dur <= 0) { tween = null; view.k = k1; view.x = t.x; view.y = t.y; clampView(); dirty = true; kick(); return; }
      tween = { t0: performance.now(), dur, k0: view.k, x0: view.x, y0: view.y, k1, x1: t.x, y1: t.y };
      kick();
    }
    function fit(animate = true) {
      if (!N.length) return;
      spot = null;
      const t = fitTarget();
      fitK = t.k;
      if (animate) { flyTo(t); touched = false; } else { tween = null; goal = null; inertia = null; view.k = t.k; view.x = t.x; view.y = t.y; dirty = true; kick(); }
    }
    function zoomAt(f, ax, ay) {
      touched = true; tween = null; inertia = null;
      const k0 = goal ? goal.k : view.k, k1 = clampK(k0 * f);
      const wx = (ax - W / 2 - view.x) / view.k, wy = (ay - H / 2 - view.y) / view.k;
      goal = { k: k1, anchor: { ax, ay, wx, wy } };
      kick();
    }
    function panBy(dx, dy) {
      touched = true; tween = null; inertia = null;
      const b = goal && !goal.anchor ? goal : view;
      goal = { k: goal ? goal.k : view.k, x: b.x + dx, y: b.y + dy, anchor: null };
      kick();
    }
    // The view that shows a world rectangle with some screen padding around it.
    function viewForRect(x0, y0, x1, y1, padX, padY, maxK, minK, extraB = 0) {
      const p = pads(); p.bottom += extraB;
      const w = Math.max(60, x1 - x0), h = Math.max(60, y1 - y0);
      let k = Math.min(maxK, (W - (p.left || 0) - 2 * padX) / w, (H - p.top - p.bottom - 2 * padY) / h);
      k = clampK(Math.max(k, minK || KMIN));
      return { k, x: -((x0 + x1) / 2) * k + (p.left || 0) / 2, y: -((y0 + y1) / 2) * k + (p.top - p.bottom) / 2 };
    }
    function rectOf(list) {
      let x0 = 1e9, x1 = -1e9, y0 = 1e9, y1 = -1e9;
      for (const n of list) { x0 = Math.min(x0, n.hx); x1 = Math.max(x1, n.hx); y0 = Math.min(y0, n.hy); y1 = Math.max(y1, n.hy); }
      return { x0, y0, x1, y1 };
    }
    // The view for a group of notes: all of them if their names can fit, otherwise zoomed in on the middle (the most linked notes sit there)
    // far enough that the names under the balls have room.
    function groupView(ms) {
      const r = rectOf(ms);
      let minK = fitK * 1.6;
      if (ms.length > 2) {
        const nn = ms.map((a) => { let b = 1e9; for (const m of ms) if (m !== a) b = Math.min(b, Math.hypot(a.hx - m.hx, a.hy - m.hy)); return b; }).sort((a, b) => a - b);
        const med = nn[Math.floor(nn.length / 2)] || 100;
        minK = Math.max(minK, Math.min(KMAX, (touchDevice || W < 700 ? 64 : 56) / med));
      }
      return viewForRect(r.x0, r.y0, r.x1, r.y1, 70, 80, 6, minK);
    }
    function focusCluster(ci) {
      const c = CL[ci];
      if (!c || !c.ms.length) return;
      spot = new Set(c.ms);
      flyTo(groupView(c.ms));
    }

    function focusNodeObj(n, select = true) {
      if (!n) return;
      spot = null;
      const list = [n, ...n.nb.filter((m) => m.visT > 0)];
      const r = rectOf(list);
      const iso = list.length === 1;
      const eb = Math.min(150, H * 0.2);   // the note card at the bottom must not hide the note
      const v = viewForRect(r.x0, r.y0, r.x1, r.y1, 90, 80, iso ? 2.4 : 3.2, Math.min(fitK * 1.5, 2.2), eb);
      if (iso) { v.x = -n.hx * v.k + (pads().left || 0) / 2; v.y = -n.hy * v.k + (pads().top - pads().bottom - eb) / 2; }
      flyTo(v);
      if (select) { sel = n; setHl(); pulse(); }
    }
    const pulse = () => { pulseUntil = performance.now() + (reduce ? 0 : 8000); };

    // ---------- highlight / filter / search ----------
    function setHl() {
      hlNode = hover || kb || sel || null;
      hlSet = hlNode && highlightMode === 'neighbors' ? new Set([hlNode, ...hlNode.nb]) : null;
      for (const n of N) { n.dhT = hlSet && !hlSet.has(n) ? 1 : 0; n.hvT = n === hover ? 1 : (n === sel || n === kb) ? 0.6 : 0; }
      for (const e of L) e.hT = hlSet && (e.s === hlNode || e.t === hlNode) ? 1 : 0;
      dirty = true; kick();
    }
    function applyFilter() {
      for (const n of N) n.visT = !filter || filter.has(n.area) ? 1 : 0;
      if (sel && sel.visT === 0) sel = null;
      if (kb && kb.visT === 0) kb = null;
      if (hover && hover.visT === 0) hover = null;
      setHl();
    }
    function applySearch() {
      const q = search;
      for (const n of N) { n.match = !q || n.low.includes(q); n.dsT = n.match ? 0 : 1; }
      for (const c of CL) c.cmT = !q || c.ms.some((n) => n.match) || c.name.toLowerCase().includes(q) ? 1 : 0.3;
      dirty = true; kick();
    }
    const visibleNodes = () => N.filter((n) => n.visT > 0 && (!search || n.match));

    // ---------- text helpers ----------
    const sn = (v) => Math.round(v * dpr) / dpr;
    function uw(text, wt) {
      const key = wt + text;
      let v = unit[key];
      if (v === undefined) { ctx.font = `${wt} 100px ${C.font}`; v = unit[key] = ctx.measureText(text).width / 100; }
      return v;
    }
    function wrap(text, fs, wide) {
      const key = fs + (wide ? 'w|' : '|') + text;
      let out = wrapCache.get(key);
      if (out) return out;
      // Whole name, on up to three lines (never cut off with dots); a single word longer than a line is broken.
      const maxW = fs * (wide ? 15 : 9.5), m = (t) => uw(t, 500) * fs;
      if (m(text) <= maxW) out = [text];
      else {
        const words = text.split(' ').flatMap((w) => {
          const parts = [];
          while (m(w) > maxW * 1.45 && w.length > 4) { let k = w.length - 1; while (k > 3 && m(w.slice(0, k)) > maxW * 1.45) k--; parts.push(w.slice(0, k)); w = w.slice(k); }
          parts.push(w); return parts;
        });
        out = []; let line = '';
        for (const w of words) {
          const tryL = line ? line + ' ' + w : w;
          if (!line || m(tryL) <= maxW) line = tryL; else { out.push(line); line = w; }
        }
        if (line) out.push(line);
        // Balance: when it is three lines but two would fit if the box were a bit wider, the lines stay as they are (rare).
      }
      if (wrapCache.size > 3000) wrapCache.clear();
      wrapCache.set(key, out);
      return out;
    }

    // Text with its halo is drawn once into a small bitmap and then stamped: far cheaper than strokeText every frame, and crisp on high-DPI screens.
    // Sprites are made at a few fixed sizes (a ladder) and scaled a little when stamped, so zooming never makes hundreds of new bitmaps.
    const ladder = (ls, v) => { for (const x of ls) if (x >= v - 0.01) return x; return ls[ls.length - 1]; };
    const NOTE_L = [9.5, 10.5, 11.5, 12.5, 14, 16, 18, 20], FOLD_L = [10, 12, 14.5, 17.5, 21, 25, 30, 36];
    let spriteBudget = 60;
    function sprite(lines, size, wt, fill, halo) {
      const key = wt + '|' + size + '|' + fill + '|' + halo + '|' + dpr + '|' + lines.join('\n');
      let sp = sprites.get(key);
      if (sp) return sp;
      if (spriteBudget <= 0) { needMore = true; return null; }   // too many new bitmaps this frame: the rest follows next frame
      spriteBudget--;
      if (sprites.size > 1500) sprites.clear();
      const lh = size + 2, pad = Math.ceil(halo) + 2;
      let w = 0; for (const t of lines) w = Math.max(w, uw(t, wt) * size);
      const cw = Math.ceil(w) + 2 * pad, ch = Math.ceil(lines.length * lh) + 2 * pad;
      const cv = document.createElement('canvas');
      cv.width = Math.ceil(cw * dpr); cv.height = Math.ceil(ch * dpr);
      const c = cv.getContext('2d');
      c.scale(dpr, dpr);
      c.font = `${wt} ${size}px ${C.font}`; c.textAlign = 'center'; c.lineJoin = 'round'; c.lineWidth = halo; c.strokeStyle = C.bg; c.fillStyle = fill;
      lines.forEach((t, j) => { const y = pad + size + j * lh - 1; c.strokeText(t, cw / 2, y); c.fillText(t, cw / 2, y); });
      sp = { cv, cw, ch, pad, size };
      sprites.set(key, sp);
      return sp;
    }
    const stamp = (sp, x, baseY, scale) => {   // x = center, baseY = first baseline
      if (!sp) return;
      const w = sp.cw * scale, h = sp.ch * scale;
      ctx.drawImage(sp.cv, sn(x - w / 2), sn(baseY - (sp.pad + sp.size - 1) * scale), w, h);
    };

    // ---------- animation step ----------
    const ez = (c, t, dt, tau) => (reduce ? t : Math.abs(t - c) < 0.004 ? t : c + (t - c) * (1 - Math.exp(-dt / tau)));
    function anim(dt, now) {
      let more = false;
      // Camera: timed fly-to.
      if (tween) {
        const u = clamp((now - tween.t0) / tween.dur, 0, 1), e = easeIO(u), tw = tween;
        const lk = lerp(Math.log(tw.k0), Math.log(tw.k1), e), k = Math.exp(lk);
        let s = e;
        if (Math.abs(Math.log(tw.k1 / tw.k0)) > 0.02) s = (1 / k - 1 / tw.k0) / (1 / tw.k1 - 1 / tw.k0);
        const cx0 = -tw.x0 / tw.k0, cy0 = -tw.y0 / tw.k0, cx1 = -tw.x1 / tw.k1, cy1 = -tw.y1 / tw.k1;
        view.k = k; view.x = -lerp(cx0, cx1, s) * k; view.y = -lerp(cy0, cy1, s) * k;
        if (u >= 1) { view.k = tw.k1; view.x = tw.x1; view.y = tw.y1; tween = null; clampView(); } else more = true;
        dirty = true;
      } else if (goal) {
        // Eased zoom/pan: exponential ease in log-zoom, so every step feels the same at every zoom level.
        const t = reduce ? 1 : 1 - Math.exp(-dt / 0.07);
        const lk = Math.log(view.k), lg = Math.log(goal.k);
        const done = Math.abs(lg - lk) < 0.002;
        const nk = done ? goal.k : Math.exp(lk + (lg - lk) * t);
        let fin = done;
        if (goal.anchor) {
          const a = goal.anchor;
          view.k = nk; view.x = a.ax - W / 2 - a.wx * nk; view.y = a.ay - H / 2 - a.wy * nk;
        } else {
          const dx = goal.x - view.x, dy = goal.y - view.y;
          if (Math.abs(dx) < 0.3 && Math.abs(dy) < 0.3) { view.x = goal.x; view.y = goal.y; } else { view.x += dx * t; view.y += dy * t; fin = false; }
          view.k = nk;
        }
        clampView();
        if (fin) goal = null; else more = true;
        dirty = true;
      } else if (inertia) {
        // Kinetic panning: the map keeps gliding after a flick and slows down with friction.
        view.x += inertia.vx * dt; view.y += inertia.vy * dt;
        const f = Math.exp(-dt / 0.33);
        inertia.vx *= f; inertia.vy *= f;
        const ox = view.x, oy = view.y;
        clampView();
        if (view.x !== ox) inertia.vx = 0;
        if (view.y !== oy) inertia.vy = 0;
        if (Math.hypot(inertia.vx, inertia.vy) < 14) inertia = null; else more = true;
        dirty = true;
      }
      // Entrance: balls grow in, folder by folder.
      if (entStart) {
        const te = now - entStart;
        for (const n of N) n.ent = reduce ? 1 : clamp((te - n.delay) / 320, 0, 1);
        for (const c of CL) c.ent = reduce ? 1 : clamp((te - c.delay) / 300, 0, 1);
        dirty = true;
        if (te >= 640 || reduce) { entStart = 0; for (const n of N) n.ent = 1; for (const c of CL) c.ent = 1; } else more = true;
      }
      // Per-note easing: hover size, visibility (filter), dimming (search, highlight), label fade.
      for (const n of N) {
        const hv = ez(n.hv, n.hvT || 0, dt, 0.07), vis = ez(n.vis, n.visT, dt, 0.16), ds = ez(n.ds, n.dsT, dt, 0.18), dh = ez(n.dh, n.dhT, dt, 0.14);
        const la = ez(n.la, n.laT, dt, n.laT > n.la ? 0.1 : 0.14);
        if (hv !== n.hv || vis !== n.vis || ds !== n.ds || dh !== n.dh || la !== n.la) {
          n.hv = hv; n.vis = vis; n.ds = ds; n.dh = dh; n.la = la; dirty = true;
          if (hv !== (n.hvT || 0) || vis !== n.visT || ds !== n.dsT || dh !== n.dhT || la !== n.laT) more = true;
        }
        n.al = n.vis * (1 - 0.82 * Math.max(n.ds, search && n.match ? 0 : n.dh));
        // Spring back home after a drag: a soft spring with a small overshoot.
        if (n === (drag && drag.node) && drag.grab) {
          const t = reduce ? 1 : 1 - Math.exp(-dt / 0.035);
          n.x += (drag.gx - n.x) * t; n.y += (drag.gy - n.y) * t; dirty = true; more = true;
        } else if (n.back) {
          const dx = n.hx - n.x, dy = n.hy - n.y;
          if (reduce || (Math.hypot(dx, dy) < 0.4 && Math.hypot(n.svx, n.svy) < 4)) { n.x = n.hx; n.y = n.hy; n.svx = n.svy = 0; n.back = false; }
          else { n.svx += (dx * 230 - n.svx * 21) * dt; n.svy += (dy * 230 - n.svy * 21) * dt; n.x += n.svx * dt; n.y += n.svy * dt; more = true; }
          dirty = true;
        }
      }
      for (const e of L) { const h = ez(e.h, e.hT, dt, 0.12); if (h !== e.h) { e.h = h; dirty = true; if (h !== e.hT) more = true; } }
      for (const c of CL) {
        let a = 0; for (const n of c.ms) a += n.al; a = c.ms.length ? a / c.ms.length : 0;
        const cm = ez(c.cm, c.cmT, dt, 0.2), lm = ez(c.lm, labelMode === 'none' ? 0 : 1, dt, 0.15), fa = ez(c.fa, c.faT, dt, 0.15);
        if (a !== c.al || cm !== c.cm || lm !== c.lm || fa !== c.fa) { c.al = a; c.cm = cm; c.lm = lm; c.fa = fa; dirty = true; if (cm !== c.cmT || fa !== c.faT) more = true; }
      }
      const h2 = ez(hlAmt, hlNode && hlSet ? 1 : 0, dt, 0.14), l2 = ez(linkA, linksVisible ? 1 : 0, dt, 0.18), m2 = ez(mmA, mmWanted ? 1 : 0, dt, 0.18);
      if (h2 !== hlAmt || l2 !== linkA || m2 !== mmA) { hlAmt = h2; linkA = l2; mmA = m2; dirty = true; more = true; }
      // Pulsing ring around the current / selected note for a few seconds.
      if (pulseUntil > now && (cur || sel)) { dirty = true; more = true; }
      return more;
    }
    let mmWanted = false;

    // ---------- drawing ----------
    function draw(now) {
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, W, H);
      const k = view.k, z = k / fitK;
      if (spot && !tween && z < 1.15) spot = null;
      const ox = W / 2 + view.x, oy = H / 2 + view.y;
      const bubA = 1 - 0.8 * sstep(2.0, 4.2, z), farT = 1 - sstep(1.3, 2.6, z), ballA = 0.78 + 0.22 * sstep(0.9, 2.0, z);
      const rs = rScale();
      needMore = false; spriteBudget = 60;
      // Project every note once.
      for (const n of N) {
        const e = n.ent > 0 ? easeBack(n.ent) : 0;
        n.sx = ox + n.x * k; n.sy = oy + n.y * k;
        n.sr = n.r * rs * (1 + 0.45 * n.hv) * Math.max(0, e) * (0.6 + 0.4 * n.vis);
        n.on = n.al > 0.01 && n.sr > 0.05 && n.sx > -n.sr - 90 && n.sx < W + n.sr + 90 && n.sy > -n.sr - 50 && n.sy < H + n.sr + 70;
      }
      // Folder bubbles: soft translucent circles behind each cluster.
      ctx.lineWidth = 1.2;
      for (const c of CL) {
        const cx = ox + c.cx * k, cy = oy + c.cy * k, R = c.R * k;
        c.on = cx + R > 0 && cx - R < W && cy + R > 0 && cy - R < H && c.ms.length > 0;
        if (!c.on) continue;
        const a = bubA * c.al * c.cm * easeOutQ(c.ent);
        if (a < 0.01) continue;
        ctx.globalAlpha = a * (dark ? 0.13 : 0.16); ctx.fillStyle = c.cd;
        ctx.beginPath(); ctx.arc(cx, cy, R, 0, 6.2832); ctx.fill();
        ctx.globalAlpha = a * (dark ? 0.32 : 0.38); ctx.strokeStyle = c.cd;
        ctx.stroke();
      }
      // Links: subtle far away, stronger near; the pointed note's links glow.
      if (linkA > 0.01) {
        const base = (0.17 + 0.22 * sstep(0.8, 3.5, z)) * linkA * (1 - 0.55 * hlAmt);
        const xw = 0.1 + 0.9 * sstep(2.5, 5, z);   // links between folders stay faint when far out
        ctx.strokeStyle = C.muted; ctx.lineWidth = z < 1.4 ? 0.8 : 1;
        const buckets = [[], [], [], [], [], [], []], xb = [[], [], [], [], [], [], []];
        for (const e of L) {
          const s = e.s, t = e.t;
          if (!s.on && !t.on) continue;
          const m = Math.min(s.al, t.al) * Math.min(s.ent, t.ent);
          const b = Math.round(m * 6);
          if (b > 0) (e.x ? xb : buckets)[b].push(e);
        }
        for (const set of [buckets, xb]) {
          for (let b = 1; b <= 6; b++) {
            if (!set[b].length) continue;
            ctx.globalAlpha = base * (b / 6) * (set === xb ? xw : 1);
            ctx.beginPath();
            for (const { s, t } of set[b]) { ctx.moveTo(s.sx, s.sy); ctx.lineTo(t.sx, t.sy); }
            ctx.stroke();
          }
        }
        if (hlAmt > 0.01 || L.some((e) => e.h > 0.01)) {
          ctx.strokeStyle = C.accent; ctx.lineWidth = 1.6;
          for (const e of L) {
            if (e.h < 0.01) continue;
            ctx.globalAlpha = 0.85 * e.h * linkA * Math.min(e.s.vis, e.t.vis);
            ctx.beginPath(); ctx.moveTo(e.s.sx, e.s.sy); ctx.lineTo(e.t.sx, e.t.sy); ctx.stroke();
          }
        }
      }
      // Balls.
      ctx.lineWidth = 1;
      for (const n of N) {
        if (!n.on) continue;
        const isCur = n.id === cur;
        ctx.globalAlpha = n.al * (ballA + (1 - ballA) * Math.max(n.hv, isCur ? 1 : 0));
        if (n.hv > 0.05) {   // soft halo under the pointed note
          ctx.globalAlpha *= 0.2 * n.hv; ctx.fillStyle = n.cd;
          ctx.beginPath(); ctx.arc(n.sx, n.sy, n.sr + 7 * n.hv, 0, 6.2832); ctx.fill();
          ctx.globalAlpha = n.al * (ballA + (1 - ballA) * Math.max(n.hv, isCur ? 1 : 0));
        }
        ctx.fillStyle = isCur ? C.accent : n.cd;
        ctx.beginPath(); ctx.arc(n.sx, n.sy, n.sr, 0, 6.2832); ctx.fill();
        ctx.strokeStyle = n.hv > 0.05 ? C.text : C.bg;
        ctx.globalAlpha *= n.hv > 0.05 ? 0.35 + 0.65 * n.hv : 0.55;
        ctx.stroke();
      }
      // Rings: current note (accent), selected note (text), keyboard focus (text, dashed gap).
      const pls = pulseUntil > now ? 0.5 + 0.5 * Math.sin(now / 1000 * 3.4) : 0.35;
      const ring = (n, col, grow, wd, a) => {
        ctx.globalAlpha = a * n.al; ctx.strokeStyle = col; ctx.lineWidth = wd;
        ctx.beginPath(); ctx.arc(n.sx, n.sy, n.sr + grow, 0, 6.2832); ctx.stroke();
      };
      const curN = cur ? idx.get(cur) : null;
      if (curN && curN.on) { ring(curN, C.accent, 4 + 3 * pls, 2, 0.75 - 0.4 * pls); }
      if (sel && sel.on && sel !== curN) { ring(sel, C.text, 4 + 3 * pls, 2, 0.8 - 0.4 * pls); }
      if (sel && sel.on && sel === curN) { ring(sel, C.text, 9 + 2 * pls, 1.5, 0.5); }
      if (kb && kb.on && canvas.matches(':focus-visible')) { ring(kb, C.bg, 7, 4.5, 1); ring(kb, C.text, 7, 2, 1); }

      // ---- Note names: centered under each ball, wrapped to two lines, important ones first, no overlaps.
      const fs = clamp(12.5 + 3.5 * Math.log2(k), touchDevice ? 10.5 : 9.5, 20), fsq = ladder(NOTE_L, fs), fsc = fs / fsq;
      const cands = [];
      const searching = !!search;
      for (const n of N) {
        let want = false, pri = 0;
        if (n.on) {
          pri = n === hover ? 5 : (n === kb || n === sel) ? 4 : n.id === cur ? 3 : hlSet && hlSet.has(n) ? 2 : (searching && n.match) || (spot && spot.has(n)) ? 1 : 0;
          if (labelMode === 'none') want = pri >= 4;
          else if (labelMode === 'folders') want = pri >= 2;
          else if (labelMode === 'all') want = z > 0.55 || pri >= 1;
          else want = pri >= 1 || z >= 1.3 + (1 - n.imp) * 2.2;
          if (n.al < 0.3 && pri < 2) want = false;
        }
        if (want) cands.push({ n, pri });
        else if (n.laT !== 0) { n.laT = 0; }
      }
      cands.sort((a, b) => b.pri - a.pri || b.n.imp - a.n.imp);
      const cfsNear = clamp(10 + 7 * Math.sqrt(k), 11, 20);
      // folder name placement first, so note names make room for them
      const folderDraw = [];
      const resv = GC.reserved ? GC.reserved(host) : [];   // names keep out from under the legend and the toolbar
      const taken = resv.slice();
      for (const ci of clusterOrder) {
        const c = CL[ci];
        if (!c.on || c.lm < 0.02 || c.al < 0.05) continue;
        const R = c.R * k;
        const w1 = uw(c.name, 700);
        let size = lerp(cfsNear, clamp(R * 0.34, 12, 28), farT);
        if (farT > 0.2) size = Math.min(size, Math.max(9.5, (R * 1.75) / w1));
        const cx = ox + c.cx * k, cy = oy + c.cy * k;
        const topPy = oy + c.topY * k - 0.9 * n0(c) * rs - 12;
        const place = () => {
          const w = w1 * size;
          let px = clamp(cx, w / 2 + 8, W - w / 2 - 8), py = lerp(topPy, cy + size * 0.35, farT);
          if (farT >= 0.5 && w > R * 2.1) py = cy + R + size + 2;   // a name wider than its bubble goes just below it
          if (farT < 0.5 && py < 30 && cy + R > 50) py = 30;
          return { px, py, box: { x0: px - w / 2 - 4, x1: px + w / 2 + 4, y0: py - size - 2, y1: py + 5 } };
        };
        let pl = place(), blocked = false;
        if (farT < 0.5) {
          for (let row = 0; row < 3 && taken.some((t) => overlap(pl.box, t)); row++) { pl.py -= size + 4; pl.box.y0 -= size + 4; pl.box.y1 -= size + 4; }
          blocked = resv.some((t) => overlap(pl.box, t));
        } else {
          // Far out: shrink a name that collides with another one, hide it if that is not enough.
          for (let tries = 0; tries < 3 && size > 9 && taken.some((t) => overlap(pl.box, t)); tries++) { size = Math.max(9, size * 0.86); pl = place(); }
          for (let row = 0; row < 2 && taken.some((t) => overlap(pl.box, t)); row++) { pl.py += size + 3; pl.box.y0 += size + 3; pl.box.y1 += size + 3; }   // try one or two lines lower
          blocked = taken.some((t) => overlap(pl.box, t));
        }
        c.faT = blocked ? 0 : 1;
        if (!blocked) taken.push(pl.box);
        if (c.fa > 0.01 || !blocked) folderDraw.push({ c, px: pl.px, py: pl.py, size, box: pl.box, a: c.lm * c.fa * Math.min(1, c.al * 1.4) * c.cm * easeOutQ(c.ent) });
        if (c.fa !== c.faT) needMore = true;
      }
      const lblBoxes = taken.slice();
      if (mmRect && mmA > 0.3) lblBoxes.push({ x0: mmRect.x - 4, y0: mmRect.y - 4, x1: mmRect.x + mmRect.w + 4, y1: mmRect.y + mmRect.h + 4 });
      const shown = [];
      for (const { n, pri } of cands) {
        const lines = wrap(n.label, fsq, pri >= 4);
        let w = 0; for (const t of lines) w = Math.max(w, uw(t, 500) * fs);
        const h = lines.length * (fs + 2);
        const b = { x0: n.sx - w / 2 - 2, y0: n.sy + n.sr + 1, x1: n.sx + w / 2 + 2, y1: n.sy + n.sr + h + 3 };
        let ok = b.x1 > 0 && b.x0 < W && b.y1 > 0 && b.y0 < H;
        if (ok && pri < 2) { for (let i = 0; i < lblBoxes.length; i++) if (overlap(b, lblBoxes[i])) { ok = false; break; } }
        else if (ok) { for (let i = 0; i < taken.length; i++) if (overlap(b, taken[i]) && pri < 4) { /* names of the pointed note always win */ } }
        n.laT = ok ? 1 : 0;
        if (ok) { lblBoxes.push(b); shown.push({ n, lines, pri }); }
      }
      // Draw labels that are visible or still fading out.
      const drawn = new Set(shown.map((s) => s.n));
      const fading = [];
      for (const n of N) if (n.la > 0.01 && n.on && !drawn.has(n)) fading.push({ n, lines: wrap(n.label, fsq, false), pri: 0 });
      for (const lst of [fading, shown.slice().reverse()]) {
        for (const { n, lines, pri } of lst) {
          const a = n.la * clamp((n.al - 0.2) / 0.8, 0, 1) * (pri >= 2 ? 1 : 0.92);
          if (a < 0.01) continue;
          ctx.globalAlpha = a;
          n.lb = { fs, h: lines.length * (fs + 2), w: Math.max(...lines.map((t) => uw(t, 500) * fs)) };
          stamp(sprite(lines, fsq, pri >= 4 ? 700 : 500, C.text, 3.5), n.sx, n.sy + n.sr + fs + 2 + (1 - n.la) * 2, fsc);
        }
      }
      for (const n of N) if (n.la !== n.laT && n.on) needMore = true;
      // ---- Folder names on top.
      labelBoxes = [];
      for (const f of folderDraw) {
        const c = f.c, sq = ladder(FOLD_L, f.size);
        ctx.globalAlpha = Math.min(1, f.a);
        stamp(sprite([c.name], sq, 700, c.ct, 4.5), f.px, f.py, f.size / sq);
        if (f.a > 0.3) labelBoxes.push({ ci: c.ci, ...f.box });
      }
      ctx.globalAlpha = 1;
      drawMinimap(k, z, ox, oy);
      if (GC && ui && ui.setLevel) ui.setLevel(z * 100);
    }
    const n0 = (c) => c.ms[0] ? c.ms[0].r : 6;
    const easeOutQ = (t) => 1 - (1 - t) * (1 - t);
    const overlap = (a, b) => a.x0 < b.x1 && a.x1 > b.x0 && a.y0 < b.y1 && a.y1 > b.y0;

    // ---------- minimap ----------
    function drawMinimap(k, z, ox, oy) {
      mmWanted = W >= 500 && z > 1.35 && N.length > 3;
      if (mmA < 0.02) { mmRect = null; return; }
      const bw = bbox.x1 - bbox.x0 || 1, bh = bbox.y1 - bbox.y0 || 1;
      const MW = 132, MH = clamp(MW * bh / bw, 56, 110), pad = 7;
      const x0 = 12, y0 = H - (pads().nav ? 128 : 52) - MH;
      mmRect = { x: x0, y: y0, w: MW, h: MH, pad, bw, bh };
      const sc = Math.min((MW - 2 * pad) / bw, (MH - 2 * pad) / bh);
      const mx = x0 + MW / 2 - ((bbox.x0 + bbox.x1) / 2) * sc, my = y0 + MH / 2 - ((bbox.y0 + bbox.y1) / 2) * sc;
      mmRect.sc = sc; mmRect.mx = mx; mmRect.my = my;
      ctx.globalAlpha = 0.9 * mmA; ctx.fillStyle = C.bg;
      rr(x0, y0, MW, MH, 9); ctx.fill();
      ctx.globalAlpha = 0.9 * mmA; ctx.strokeStyle = C.line; ctx.lineWidth = 1; ctx.stroke();
      ctx.save(); rr(x0, y0, MW, MH, 9); ctx.clip();
      for (const c of CL) {
        if (!c.ms.length) continue;
        ctx.globalAlpha = 0.28 * mmA * c.al; ctx.fillStyle = c.cd;
        ctx.beginPath(); ctx.arc(mx + c.cx * sc, my + c.cy * sc, c.R * sc, 0, 6.2832); ctx.fill();
      }
      for (const c of CL) { ctx.globalAlpha = 0.95 * mmA * c.al; ctx.fillStyle = c.cd; for (const n of c.ms) ctx.fillRect(mx + n.hx * sc - 1, my + n.hy * sc - 1, 2, 2); }
      // the part of the map you can see
      const vx0 = mx + ((-W / 2 - view.x) / k) * sc, vy0 = my + ((-H / 2 - view.y) / k) * sc, vw = (W / k) * sc, vh = (H / k) * sc;
      ctx.globalAlpha = 0.9 * mmA; ctx.strokeStyle = C.accent; ctx.lineWidth = 1.5;
      ctx.strokeRect(vx0, vy0, vw, vh);
      ctx.globalAlpha = 0.08 * mmA; ctx.fillStyle = C.accent; ctx.fillRect(vx0, vy0, vw, vh);
      ctx.restore();
      ctx.globalAlpha = 1;
    }
    function rr(x, y, w, h, r) {
      ctx.beginPath(); ctx.moveTo(x + r, y); ctx.arcTo(x + w, y, x + w, y + h, r); ctx.arcTo(x + w, y + h, x, y + h, r); ctx.arcTo(x, y + h, x, y, r); ctx.arcTo(x, y, x + w, y, r); ctx.closePath();
    }
    const inMinimap = (p) => !!mmRect && mmA > 0.3 && p.x >= mmRect.x && p.x <= mmRect.x + mmRect.w && p.y >= mmRect.y && p.y <= mmRect.y + mmRect.h;
    function minimapTo(p) {
      const wx = (p.x - mmRect.mx) / mmRect.sc, wy = (p.y - mmRect.my) / mmRect.sc;
      view.x = -wx * view.k; view.y = -wy * view.k; clampView(); dirty = true; kick();
    }

    // ---------- frame loop ----------
    function frame(ts) {
      raf = 0;
      if (destroyed) return;
      const dt = lastTs ? Math.min(0.05, (ts - lastTs) / 1000) : 0.016;
      lastTs = ts;
      let more = anim(dt, ts);
      if (dirty) {
        dirty = false;
        draw(ts);
        if (needMore) more = true;
      }
      notify();
      if (more) kick(); else lastTs = 0;
    }
    function kick() { if (!raf && !destroyed) raf = requestAnimationFrame(frame); }

    // ---------- state out ----------
    const zoomPercent = () => Math.round((view.k / fitK) * 100);
    function getState() {
      return { zoomPercent: zoomPercent(), mode: '2d', selected: sel ? sel.id : null, labelMode, linksVisible, filter: filter ? [...filter] : null, search };
    }
    function notify() {
      if (!onChange) return;
      const sig = zoomPercent() + '|' + (sel ? sel.id : '') + '|' + labelMode + '|' + linksVisible + '|' + (filter ? [...filter].join(',') : '*') + '|' + search;
      if (sig === lastSig) return;
      lastSig = sig;
      try { onChange(getState()); } catch (e) { console.error(e); }
    }

    // ---------- picking ----------
    const pick = (x, y, fat) => {
      let best = null, bd = 1e9;
      for (const n of N) {
        if (n.visT === 0 || n.vis < 0.4 || (search && !n.match && n.ds > 0.6 && !fat)) continue;
        const p = toScreen(n), d = Math.hypot(p.x - x, p.y - y), r = Math.max(baseR(n), fat ? 16 : 10);
        if (d < r + 4 && d < bd) { best = n; bd = d; }
      }
      return best;
    };
    const pickLabel = (x, y) => labelBoxes.find((b) => x >= b.x0 && x <= b.x1 && y >= b.y0 - 4 && y <= b.y1 + 4) || null;
    // Any point inside a folder bubble counts as that folder (the smallest bubble that contains it wins), unless the bubble already fills the screen.
    const pickBubble = (x, y) => {
      let best = null, bd = 1e9;
      const lim = Math.min(W, H) * 0.46;
      for (const c of CL) {
        if (!c.ms.length || c.al < 0.3 || c.cm < 0.5) continue;
        const R = c.R * view.k;
        if (R > lim) continue;
        const d = Math.hypot(W / 2 + view.x + c.cx * view.k - x, H / 2 + view.y + c.cy * view.k - y);
        if (d < R + 6 && R < bd) { best = c; bd = R; }
      }
      return best;
    };
    // The view a tap on a bubble flies to, or null when that would not zoom in.
    const bubbleView = (c) => {
      const v = groupView(c.ms);
      return v.k > view.k * 1.12 ? v : null;
    };
    const local = (e) => { const r = canvas.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; };
    let hitVia = '';
    function nodeAt(p, touch) {
      hitVia = 'ball';
      let n = pick(p.x, p.y, touch);
      if (n && pickLabel(p.x, p.y)) { const q = toScreen(n); if (Math.hypot(q.x - p.x, q.y - p.y) > baseR(n) + 3) n = null; }   // a folder name wins over a note that is only near
      if (!n && !pickLabel(p.x, p.y)) {   // a tap on a note's name opens that note
        hitVia = 'name';
        let best = 1e9;
        for (const m of N) {   // only names that are really drawn count
          if (m.visT === 0 || m.vis < 0.4 || !m.on || m.la < 0.5 || !m.lb) continue;
          const dx = Math.abs(p.x - m.sx), dy = p.y - (m.sy + m.sr);
          if (dy > -3 && dy < m.lb.h + 8 && dx < m.lb.w / 2 + 6 && dx + dy < best) { best = dx + dy; n = m; }
        }
      }
      return n;
    }
    // What a pointer at p aims at. A dot too small to aim at (under 6 px, 9 for a finger) does not count: the click then zooms into its folder bubble instead.
    function aimAt(p, touch) {
      const n = nodeAt(p, touch);
      if (n && hitVia === 'ball' && n.la < 0.5 && baseR(n) < (touch ? 9 : 6)) { const b = pickBubble(p.x, p.y); if (b && bubbleView(b)) return null; }
      return n;
    }
    function setHover(n) { if (n !== hover) { hover = n; setHl(); } }
    function openNode(n) { sel = n; setHl(); try { onOpen(n.id); } catch (e) { console.error(e); } }

    // ---------- pointer input ----------
    // Mouse drag / one finger = pan (with inertia), two fingers = pinch + pan, tap = open, long-press on a note = pick it up.
    const pointers = new Map();
    let drag = null, moved = 0, pinch = null, lastTap = null, holdTimer = 0, mmDrag = false, samples = [];
    const TAP = () => (touchDevice ? 10 : 6);
    const dropNode = () => { if (drag && drag.node) { drag.node.fixed = false; drag.node.back = true; kick(); } };
    canvas.addEventListener('pointerdown', (e) => {
      if (e.pointerType === 'mouse' && e.button !== 0) return;
      canvas.setPointerCapture(e.pointerId);
      const p = local(e);
      if (pointers.size === 0 && inMinimap(p)) { mmDrag = true; tween = null; goal = null; inertia = null; touched = true; minimapTo(p); return; }
      pointers.set(e.pointerId, p);
      moved = 0; goal = null; tween = null; inertia = null; touched = true; clearTimeout(holdTimer); samples = [{ t: e.timeStamp, x: p.x, y: p.y }];
      if (pointers.size === 2) {
        dropNode(); drag = null;
        const [a, b] = [...pointers.values()];
        const mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2;
        pinch = { d: Math.max(10, Math.hypot(a.x - b.x, a.y - b.y)), k: view.k, wx: (mx - W / 2 - view.x) / view.k, wy: (my - H / 2 - view.y) / view.k };
        lastTap = null;
        return;
      }
      if (pointers.size > 2) return;
      const touch = e.pointerType !== 'mouse';
      const n = aimAt(p, touch);
      drag = { node: n, touch, grab: !!n && !touch, pan: !n || touch, ox: p.x, oy: p.y, vx: view.x, vy: view.y, gx: 0, gy: 0 };
      if (n) { drag.gx = n.x; drag.gy = n.y; }
      if (n && touch) {
        // Pending: pan if the finger moves, pick the note up if it stays put.
        holdTimer = setTimeout(() => {
          if (drag && drag.node === n && moved < 8 && pointers.size === 1) {
            drag.grab = true; drag.pan = false; n.fixed = true; n.back = false;
            if (navigator.vibrate) try { navigator.vibrate(12); } catch { /* not supported */ }
            setHover(n); kick();
          }
        }, 380);
      } else if (n) { n.fixed = true; n.back = false; }
    });
    canvas.addEventListener('pointermove', (e) => {
      const p = local(e);
      if (mmDrag) { minimapTo(p); return; }
      if (pointers.has(e.pointerId)) pointers.set(e.pointerId, p);
      if (pinch && pointers.size === 2) {
        const [a, b] = [...pointers.values()];
        const mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2;
        view.k = clampK(pinch.k * (Math.hypot(a.x - b.x, a.y - b.y) / pinch.d));
        view.x = mx - W / 2 - pinch.wx * view.k; view.y = my - H / 2 - pinch.wy * view.k;
        clampView(); dirty = true; kick(); return;
      }
      if (drag) {
        moved = Math.max(moved, Math.hypot(p.x - drag.ox, p.y - drag.oy));
        if (drag.pan) {
          if (moved >= (drag.touch ? 8 : 4) || drag.moving) {
            drag.moving = true; view.x = drag.vx + (p.x - drag.ox); view.y = drag.vy + (p.y - drag.oy); clampView();
            samples.push({ t: e.timeStamp, x: p.x, y: p.y }); if (samples.length > 8) samples.shift();
            canvas.classList.add('panning');
          }
        } else if (drag.grab && drag.node) {
          drag.node.back = false;
          drag.gx = (p.x - W / 2 - view.x) / view.k; drag.gy = (p.y - H / 2 - view.y) / view.k;
        }
        dirty = true; kick();
      } else if (e.pointerType === 'mouse') {
        const n = aimAt(p, false);
        const lab = pickLabel(p.x, p.y);
        const onLabel = !n && !!lab;
        setHover(n);
        canvas.classList.toggle('pointing', !!n || onLabel || inMinimap(p) || (!n && !onLabel && (() => { const b = pickBubble(p.x, p.y); return !!b && !!bubbleView(b); })()));
      }
    });
    function flick(tEnd) {
      // Speed over the last ~100 ms before release (a finger that rested before lifting does not fling).
      const last = samples[samples.length - 1];
      if (!last || reduce || tEnd - last.t > 70) return;
      let first = samples[0];
      for (const s of samples) if (last.t - s.t <= 100) { first = s; break; }
      const dt = last.t - first.t;
      if (dt < 8) return;
      const vx = ((last.x - first.x) / dt) * 1000, vy = ((last.y - first.y) / dt) * 1000;
      if (Math.hypot(vx, vy) > 160) { inertia = { vx: clamp(vx, -4000, 4000), vy: clamp(vy, -4000, 4000) }; kick(); }
    }
    const end = (e) => {
      if (mmDrag) { mmDrag = false; return; }
      const had = pointers.delete(e.pointerId);
      clearTimeout(holdTimer);
      canvas.classList.remove('panning');
      if (pinch) {
        if (pointers.size < 2) {
          pinch = null;
          // The finger that stays down keeps panning, and never counts as a tap.
          const rest = [...pointers.values()][0];
          drag = rest ? { pan: true, touch: true, moving: true, ox: rest.x, oy: rest.y, vx: view.x, vy: view.y } : null;
          samples = rest ? [{ t: e.timeStamp, x: rest.x, y: rest.y }] : [];
          moved = 99;
        }
        return;
      }
      if (!had || !drag) return;
      const d = drag; drag = null;
      const p = local(e), isTap = e.type === 'pointerup' && moved < TAP();
      if (d.node) {
        d.node.fixed = false;
        if (isTap) openNode(d.node);   // not moved = open, however long the press or slow the device; moved = drag
        else { d.node.back = true; kick(); }
        if (d.touch) setHover(null); else setHover(aimAt(p, false));
      } else if (isTap) {
        const lb = pickLabel(p.x, p.y), bub = !lb && pickBubble(p.x, p.y), bv = bub && bubbleView(bub);
        const now = performance.now();
        if (lb) { focusCluster(lb.ci); lastTap = null; }
        else if (bv) { spot = new Set(bub.ms); flyTo(bv); lastTap = null; if (sel || kb) { sel = null; kb = null; setHl(); } }
        else if (lastTap && now - lastTap.t < 330 && Math.hypot(p.x - lastTap.x, p.y - lastTap.y) < 32) { zoomAt(2.6, p.x, p.y); lastTap = null; }
        else {
          lastTap = { t: now, x: p.x, y: p.y };
          if (sel || kb) { sel = null; kb = null; setHl(); }   // a tap on empty background deselects
        }
      } else if (d.pan && d.moving && e.type === 'pointerup') flick(e.timeStamp);
    };
    canvas.addEventListener('pointerup', end);
    canvas.addEventListener('pointercancel', end);
    canvas.addEventListener('pointerleave', (e) => { if (hover && e.pointerType === 'mouse') setHover(null); });
    canvas.addEventListener('contextmenu', (e) => e.preventDefault());
    canvas.addEventListener('wheel', (e) => {
      e.preventDefault();
      const p = local(e);
      if (!e.ctrlKey && Math.abs(e.deltaX) > Math.abs(e.deltaY) * 1.5) { goal = null; tween = null; inertia = null; touched = true; view.x -= e.deltaX; clampView(); dirty = true; kick(); return; }   // sideways trackpad swipe = pan
      zoomAt(GC.wheelFactor ? GC.wheelFactor(e) : Math.exp(-e.deltaY * (e.ctrlKey ? 0.012 : 0.0018)), p.x, p.y);
    }, { passive: false });
    canvas.style.touchAction = 'none';

    // ---------- keyboard ----------
    function setKb(n) {
      kb = n; setHl();
      if (n) {
        const p = toScreen(n), m = 90;
        if (p.x < m || p.x > W - m || p.y < m + 20 || p.y > H - m - 40 || view.k / fitK < 1.3) {
          flyTo({ k: Math.max(view.k, fitK * 1.8), x: -n.x * Math.max(view.k, fitK * 1.8), y: -n.y * Math.max(view.k, fitK * 1.8) + (pads().top - pads().bottom) / 2 }, 450);
        }
        canvas.setAttribute('aria-label', n.label + ', ' + (n.deg === 1 ? '1 link' : n.deg + ' links') + '. Enter opens it.');
        pulse();
      } else canvas.setAttribute('aria-label', A11Y);
    }
    canvas.addEventListener('focus', () => {
      if (!canvas.matches(':focus-visible') || kb) { dirty = true; kick(); return; }
      const list = visibleNodes(), c = cur && idx.get(cur);
      setKb(c && c.visT > 0 ? c : reading.find((n) => n.visT > 0) || list[0] || null);
    });
    canvas.addEventListener('blur', () => { if (kb) { kb = null; setHl(); } canvas.setAttribute('aria-label', A11Y); });
    canvas.addEventListener('keydown', (e) => {
      if (e.key === 'Tab') {
        const list = reading.filter((n) => n.visT > 0 && (!search || n.match));
        if (!list.length) return;
        let i = kb ? list.indexOf(kb) : -1;
        i += e.shiftKey ? -1 : 1;
        if (i < 0 || i >= list.length) return;   // leave the graph
        e.preventDefault(); setKb(list[i]);
      } else if (e.key === 'Enter' && kb) { e.preventDefault(); openNode(kb); }
      else if (e.key === 'Escape' && (kb || sel)) { kb = null; sel = null; setHl(); canvas.setAttribute('aria-label', A11Y); }
    });
    const onKey = (e) => {
      if (!host.isConnected || e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey) return;
      const t = e.target;
      if (t && (/^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName) || t.isContentEditable)) return;
      if (document.querySelector('.modal')) return;
      const step = 90;
      switch (e.key) {
        case '+': case '=': api.zoom(1.5); break;
        case '-': case '_': api.zoom(1 / 1.5); break;
        case '0': case 'f': case 'F': api.fit(); break;
        case 'ArrowLeft': panBy(step, 0); break;
        case 'ArrowRight': panBy(-step, 0); break;
        case 'ArrowUp': panBy(0, step); break;
        case 'ArrowDown': panBy(0, -step); break;
        default: return;
      }
      e.preventDefault();
    };
    document.addEventListener('keydown', onKey);

    // ---------- public API ----------
    const api = {
      zoom(f) { zoomAt(f, W / 2, H / 2); },
      fit() { touched = false; fit(true); },
    };
    const ui = GC.controls ? GC.controls(host, api) : null;
    const hintUi = GC.hint ? GC.hint(host, '2d') : null;

    const dlPng = () => {
      draw(performance.now());
      const out = document.createElement('canvas');
      out.width = canvas.width; out.height = canvas.height;
      const o = out.getContext('2d');
      o.fillStyle = C.bg; o.fillRect(0, 0, out.width, out.height);
      o.drawImage(canvas, 0, 0);
      out.toBlob((b) => {
        if (!b) return;
        const a = document.createElement('a');
        a.href = URL.createObjectURL(b); a.download = 'brain-graph.png';
        document.body.appendChild(a); a.click(); a.remove();
        setTimeout(() => URL.revokeObjectURL(a.href), 4000);
      }, 'image/png');
    };

    readColors();
    resize();
    layoutFixed();
    {
      let x0 = 1e9, x1 = -1e9, y0 = 1e9, y1 = -1e9;
      for (const n of N) { x0 = Math.min(x0, n.x); x1 = Math.max(x1, n.x); y0 = Math.min(y0, n.y); y1 = Math.max(y1, n.y); }
      bbox = { x0, x1, y0, y1 };
    }
    laidOut = true;
    fit(false);
    setHl();
    entStart = reduce ? 0 : performance.now();
    for (const n of N) n.ent = reduce ? 1 : 0;
    for (const c of CL) c.ent = reduce ? 1 : 0;
    pulse();
    kick();

    const pub = {
      zoom(f) { api.zoom(f); },
      zoomIn() { api.zoom(1.5); },
      zoomOut() { api.zoom(1 / 1.5); },
      reset() { api.fit(); },
      fit() { api.fit(); },
      zoomTo(pct, animate = true) {
        const k = clampK(fitK * (pct / 100));
        const cx = -view.x / view.k, cy = -view.y / view.k;
        flyTo({ k, x: -cx * k, y: -cy * k }, animate ? 450 : 0);
      },
      getZoomPercent() { return view.k / fitK * 100; },
      getZoom() { return view.k / fitK; },
      getScale() { return view.k; },
      focusNode(path) { const n = idx.get(path); if (!n) return false; if (n.visT === 0) { filter = null; applyFilter(); } focusNodeObj(n, true); return true; },
      focusFolder(dir) {
        const key = dir == null ? '' : String(dir);
        let list = key && !key.includes('/') ? CL.filter((c) => c.area === key) : CL.filter((c) => c.dir === key);
        if (!list.length) list = CL.filter((c) => c.dir.startsWith(key + '/') || c.area === key);
        if (!list.length) return false;
        if (list.length === 1) { focusCluster(list[0].ci); return true; }
        // An area whose folders lie far apart (other areas sit in between): jump to the biggest folder and the ones right next to it.
        const sorted = list.slice().sort((x, y) => y.ms.length - x.ms.length), core = [sorted[0]];
        for (let grew = true; grew;) { grew = false; for (const c of sorted) if (!core.includes(c) && core.some((k) => Math.hypot(k.cx - c.cx, k.cy - c.cy) < (k.R + c.R) * 1.3 + 40)) { core.push(c); grew = true; } }
        const all = core.flatMap((c) => c.ms);
        spot = new Set(all);
        flyTo(groupView(all));
        return true;
      },
      setAreaFilter(arr) { filter = Array.isArray(arr) ? new Set(arr) : null; applyFilter(); },
      setSearch(text) { search = String(text || '').trim().toLowerCase(); applySearch(); return N.filter((n) => n.match).length; },
      setLabelMode(m) { if (['auto', 'all', 'folders', 'none'].includes(m)) { labelMode = m; dirty = true; kick(); } },
      setLinksVisible(v) { linksVisible = !!v; dirty = true; kick(); },
      setHighlightMode(m) { highlightMode = m === 'off' || m === 'none' ? 'off' : 'neighbors'; setHl(); },
      getState,
      getCamera() { const t = tween; return t ? { x: t.x1, y: t.y1, k: t.k1 } : { x: view.x, y: view.y, k: view.k }; },
      setCamera(c) { tween = null; goal = null; inertia = null; touched = true; view.k = c.k; view.x = c.x; view.y = c.y; clampView(); dirty = true; kick(); },
      // Where things are on screen right now (client pixels): used by tests and tools.
      screenInfo() {
        const r = canvas.getBoundingClientRect();
        return { w: W, h: H, k: view.k, z: view.k / fitK, notes: N.filter((n) => n.on && n.al > 0.3).map((n) => ({ id: n.id, x: r.left + n.sx, y: r.top + n.sy, r: n.sr, label: n.la > 0.5 && n.lb ? { x: r.left + n.sx, y: r.top + n.sy + n.sr + 2 + n.lb.h / 2, h: n.lb.h, w: n.lb.w } : null })),
          bubbles: CL.filter((c) => c.on && c.ms.length).map((c) => ({ ci: c.ci, name: c.name, x: r.left + W / 2 + view.x + c.cx * view.k, y: r.top + H / 2 + view.y + c.cy * view.k, r: c.R * view.k })),
          folders: labelBoxes.map((b) => ({ ci: b.ci, x: r.left + (b.x0 + b.x1) / 2, y: r.top + (b.y0 + b.y1) / 2 })) };
      },
      goHome() { const n = cur && idx.get(cur); if (n && n.visT > 0) focusNodeObj(n, true); else api.fit(); },
      randomNote() {
        const list = visibleNodes();
        if (!list.length) return null;
        const n = list[Math.floor(Math.random() * list.length)];
        focusNodeObj(n, true);
        return n.id;
      },
      exportPng: dlPng,
      refreshColors() { readColors(); dirty = true; kick(); },
      destroy() {
        destroyed = true; cancelAnimationFrame(raf); clearTimeout(holdTimer); ro.disconnect();
        document.removeEventListener('keydown', onKey);
        if (ui && ui.destroy) ui.destroy();
        if (hintUi && hintUi.destroy) hintUi.destroy();
        canvas.remove(); probe.remove();
      },
    };
    host.graphApi = pub;   // lets tools and tests reach the running graph
    return pub;
  }
  window.Graph = { mount };
})();
