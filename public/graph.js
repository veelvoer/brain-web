'use strict';
// Force-directed note graph on a canvas. Colors come from CSS tokens.
(function () {
  function mount(host, opts) {
    const { edges, current, label, onOpen } = opts;
    // Same layout every time: fixed node order and a seeded random generator.
    const nodes = [...opts.nodes].sort((a, b) => (a.p < b.p ? -1 : a.p > b.p ? 1 : 0));
    let seed = 12345;
    const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
    const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
    const canvas = document.createElement('canvas');
    canvas.className = 'graph-canvas';
    host.appendChild(canvas);
    const ctx = canvas.getContext('2d');
    const probe = document.createElement('span');
    probe.hidden = true;
    host.appendChild(probe);
    const color = (v) => { probe.style.color = `var(${v})`; return getComputedStyle(probe).color; };
    let C = {};
    const readColors = () => { C = { text: color('--text'), muted: color('--muted'), accent: color('--accent'), line: color('--line'), bg: color('--bg'), font: getComputedStyle(host).fontFamily }; };
    readColors();

    const idx = new Map();
    const N = nodes.map((n, i) => {
      const a = (i / Math.max(1, nodes.length)) * Math.PI * 2;
      const r = 60 + (i % 7) * 18;
      const o = { id: n.p, label: label(n.p), x: Math.cos(a) * r, y: Math.sin(a) * r, vx: 0, vy: 0, deg: 0, fixed: false };
      idx.set(n.p, o);
      return o;
    });
    const L = [];
    for (const [a, b] of edges) {
      const s = idx.get(a), t = idx.get(b);
      if (s && t) { L.push({ s, t }); s.deg++; t.deg++; }
    }
    for (const n of N) n.r = 4 + Math.min(8, Math.sqrt(n.deg) * 2.2);

    // Folders are clusters: each one gets a color and a label. Notes in the same folder repel less, so the cluster stays together.
    const topOf = (p) => (p.includes('/') ? p.slice(0, p.lastIndexOf('/')) : '');   // the note's folder path: each folder is its own cluster
    const clusters = [...new Set(N.map((n) => topOf(n.id)))];
    const clusterIdx = new Map(clusters.map((c, i) => [c, i]));
    // Colors are fixed per area (see graphcolors.js), so they are the same every time.
    for (const n of N) { n.ci = clusterIdx.get(topOf(n.id)); n.c = GraphColors.folderColor(topOf(n.id)); }
    GraphColors.legend(host, N.map((n) => n.id));
    const tidy = (x) => x.replace(/^\d+_/, '').replace(/^_+/, '').replace(/_/g, ' ').trim();
    const lastName = (dir) => tidy(dir.split('/').pop());
    const dupes = new Set(clusters.filter((c, i) => c && clusters.some((d, j) => j !== i && d && lastName(d) === lastName(c))).map(lastName));
    // Two folders with the same name (Hearth/Reference, Oxide/Reference) get their parent's name in front.
    const clusterName = (dir) => {
      if (!dir) return 'Start';
      const parts = dir.split('/');
      return dupes.has(lastName(dir)) && parts.length > 1 ? tidy(parts[parts.length - 2]) + ' / ' + lastName(dir) : lastName(dir);
    };
    const centroids = () => {
      const cen = clusters.map(() => ({ x: 0, y: 0, n: 0 }));
      for (const n of N) { const c = cen[n.ci]; c.x += n.x; c.y += n.y; c.n++; }
      for (const c of cen) if (c.n) { c.x /= c.n; c.y /= c.n; }
      return cen;
    };


    // Zoom range: from a small map of the whole vault (0.05x) to one note filling the screen (8x).
    const KMIN = 0.05, KMAX = 8;
    const clampK = (k) => Math.max(KMIN, Math.min(KMAX, k));
    let W = 0, H = 0, dpr = 1, hover = null, cur = current, raf = 0, dirty = true, laidOut = false, touched = false, fitK = 1, lastTs = 0;
    const view = { x: 0, y: 0, k: 1 };
    let goal = null;          // animated target: { k, x, y, anchor: { ax, ay, wx, wy } | null }
    let bbox = { x0: 0, x1: 0, y0: 0, y1: 0 };
    const members = clusters.map((c, ci) => N.filter((n) => n.ci === ci));
    const clusterOrder = [...clusters.keys()].sort((a, b) => members[b].length - members[a].length);
    let labelBoxes = [];      // cluster labels drawn last frame, so a click or tap on one can zoom to that folder
    const touchDevice = GraphColors.isTouch();

    function resize() {
      const r = host.getBoundingClientRect();
      dpr = window.devicePixelRatio || 1;
      W = Math.max(1, r.width); H = Math.max(1, r.height);
      canvas.width = Math.round(W * dpr); canvas.height = Math.round(H * dpr);
      canvas.style.width = W + 'px'; canvas.style.height = H + 'px';
      if (laidOut && !touched) fit(false);
      dirty = true; kick();
    }
    const ro = new ResizeObserver(resize);
    ro.observe(host);

    // Fixed, tidy layout: every folder is a round group (most connected note in the middle, the rest in a spiral).
    // Groups are packed in neat rows, biggest first. Same result every time.
    function layoutFixed() {
      const SP = 104, GAP = 70;
      const groups = clusters.map((c, ci) => ({ ci, c, items: N.filter((n) => n.ci === ci).sort((a, b) => b.deg - a.deg || (a.id < b.id ? -1 : 1)) }));
      for (const g of groups) {
        g.items.forEach((n, i) => {
          const rr = SP * Math.sqrt(i), a = i * 2.399963;
          n.x = Math.cos(a) * rr; n.y = Math.sin(a) * rr;
        });
        g.R = SP * Math.sqrt(Math.max(1, g.items.length - 0.5)) * 0.8 + 45;
      }
      // Folders of the same area sit next to each other (same color), areas in the same order every time; inside an area the biggest folder comes first.
      const areaRank = (c) => { const k = GraphColors.area(c ? c + '/x' : 'x').key; return k === '' ? -1 : parseInt(k, 10) || 99; };
      groups.sort((a, b) => areaRank(a.c) - areaRank(b.c) || b.items.length - a.items.length || (a.c < b.c ? -1 : 1));
      const area = groups.reduce((t, g) => t + (2 * g.R + GAP) * (2 * g.R + GAP), 0);
      // Row width follows the screen shape: wide on a computer, narrow (so the graph grows downwards) on a phone.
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
          for (const n of g.items) { n.x += cx; n.y += cy; }
          x += Math.max(2 * g.R + GAP, 210);
        }
        y += r.h;
      }
      let sx = 0, sy = 0; for (const n of N) { sx += n.x; sy += n.y; }
      sx /= N.length; sy /= N.length;
      for (const n of N) { n.x -= sx; n.y -= sy; n.hx = n.x; n.hy = n.y; }   // home position: a dragged note springs back here
    }
    const toScreen = (n) => ({ x: W / 2 + view.x + n.x * view.k, y: H / 2 + view.y + n.y * view.k });
    const neighbors = (n) => { const s = new Set([n]); for (const { s: a, t: b } of L) { if (a === n) s.add(b); if (b === n) s.add(a); } return s; };
    // Ball size follows the zoom (small when far out, big when you fly in close).
    const radiusOf = (n) => n.r * Math.max(0.45, Math.min(3.2, Math.pow(view.k, 0.7)));
    const padB = () => GraphColors.pads(W).bottom, padT = () => GraphColors.pads(W).top;   // room for the hint line and the bottom nav on a phone

    // Keep the map from being lost: some part of it always stays on screen.
    function clampView() {
      const m = Math.min(70, W * 0.2, H * 0.2), k = view.k;
      const sx0 = W / 2 + view.x + bbox.x0 * k, sx1 = W / 2 + view.x + bbox.x1 * k;
      const sy0 = H / 2 + view.y + bbox.y0 * k, sy1 = H / 2 + view.y + bbox.y1 * k;
      if (sx1 < m) view.x += m - sx1; else if (sx0 > W - m) view.x -= sx0 - (W - m);
      if (sy1 < m) view.y += m - sy1; else if (sy0 > H - m) view.y -= sy0 - (H - m);
    }

    const twAll = new Map();   // measureText cache, one table per font (a font change per frame would otherwise throw it away)
    let tw = {};
    const measure = (t) => (tw[t] !== undefined ? tw[t] : (tw[t] = ctx.measureText(t).width));
    const useFont = (f) => { ctx.font = f; tw = twAll.get(f) || (twAll.set(f, {}), twAll.get(f)); if (twAll.size > 60) twAll.clear(); };

    function draw() {
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, W, H);
      const k = view.k;
      const near = hover ? neighbors(hover) : null;
      const ox = W / 2 + view.x, oy = H / 2 + view.y;
      // Edges: one batched path when nothing is hovered (fast), the pointed note's links highlighted otherwise.
      ctx.lineWidth = 1;
      ctx.strokeStyle = C.line;
      ctx.globalAlpha = near ? 0.1 : Math.min(0.4, 0.15 + k * 0.5);
      ctx.beginPath();
      for (const { s, t } of L) {
        const ax = ox + s.x * k, ay = oy + s.y * k, bx = ox + t.x * k, by = oy + t.y * k;
        if ((ax < -20 && bx < -20) || (ax > W + 20 && bx > W + 20) || (ay < -20 && by < -20) || (ay > H + 20 && by > H + 20)) continue;
        ctx.moveTo(ax, ay); ctx.lineTo(bx, by);
      }
      ctx.stroke();
      if (near) {
        ctx.globalAlpha = 0.9; ctx.strokeStyle = C.text; ctx.beginPath();
        for (const { s, t } of L) if (s === hover || t === hover) { const a = toScreen(s), b = toScreen(t); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); }
        ctx.stroke();
      }
      // Balls.
      const labels = [];
      for (const n of N) {
        const p = toScreen(n), r = radiusOf(n);
        if (p.x < -r - 80 || p.x > W + r + 80 || p.y < -r - 40 || p.y > H + r + 60) continue;
        const isCur = n.id === cur, dim = near && !near.has(n);
        ctx.globalAlpha = dim ? 0.2 : 1;
        ctx.fillStyle = isCur ? C.accent : n === hover ? C.text : n.c;
        ctx.beginPath(); ctx.arc(p.x, p.y, r, 0, Math.PI * 2); ctx.fill();
        if (isCur) { ctx.globalAlpha = 0.5; ctx.strokeStyle = C.accent; ctx.lineWidth = 2; ctx.beginPath(); ctx.arc(p.x, p.y, r + 4, 0, Math.PI * 2); ctx.stroke(); ctx.lineWidth = 1; }
        if (!dim) labels.push({ n, p, r, pri: n === hover ? 4 : isCur ? 3 : near && near.has(n) ? 2 : 0 });
      }

      // ---- Folder names (cluster labels): always visible at every zoom. They are placed first, so note names make room for them.
      // Big folders claim their spot first; a name that would sit on a ball or another folder name moves up a little.
      const cfs = Math.max(11, Math.min(20, 10 + 7 * Math.sqrt(k)));
      useFont(`700 ${cfs}px ${C.font}`);
      labelBoxes = [];
      const cl = [], taken = labels.map((lb) => ({ x0: lb.p.x - lb.r - 1, y0: lb.p.y - lb.r - 1, x1: lb.p.x + lb.r + 1, y1: lb.p.y + lb.r + 1 }));
      const hit = (b, list) => list.some((t) => b.x0 < t.x1 && b.x1 > t.x0 && b.y0 < t.y1 && b.y1 > t.y0);
      for (const ci of clusterOrder) {
        const ms = members[ci];
        if (!ms.length) continue;
        let sx = 0, topN = ms[0], x0 = 1e9, x1 = -1e9, y0 = 1e9, y1 = -1e9;
        for (const n of ms) { sx += n.x; if (n.y < topN.y) topN = n; x0 = Math.min(x0, n.x); x1 = Math.max(x1, n.x); y0 = Math.min(y0, n.y); y1 = Math.max(y1, n.y); }
        const bx0 = ox + x0 * k, bx1 = ox + x1 * k, by0 = oy + y0 * k, by1 = oy + y1 * k;
        if (bx1 < -40 || bx0 > W + 40 || by1 < -10 || by0 > H + 40) continue;   // folder not on screen
        const text = clusterName(clusters[ci]), w = measure(text);
        let px = ox + (sx / ms.length) * k;
        let py = oy + topN.y * k - radiusOf(topN) - 12;
        px = Math.min(Math.max(px, w / 2 + 8), W - w / 2 - 8);
        if (py < 30 && by1 > 50) py = 30;                 // a big folder you zoomed into keeps its name at the top of the screen
        const mk = (x, y) => ({ x0: x - w / 2 - 4, x1: x + w / 2 + 4, y0: y - cfs - 2, y1: y + 5 });
        // Try the natural spot, then a little to the side, then higher up.
        let box = null, nx = px;
        search: for (let row = 0; row < 4; row++) {
          for (const dx of [0, -0.55, 0.55]) {
            const x = Math.min(Math.max(px + dx * w, w / 2 + 8), W - w / 2 - 8), y = py - row * (cfs + 4), b = mk(x, y);
            if (!hit(b, taken)) { box = b; nx = x; py = y; break search; }
          }
        }
        px = nx;
        if (!box) box = mk(px, py);   // no free spot: still show the name
        taken.push(box);
        cl.push({ ci, text, px, py, box });
      }
      // ---- Note names.
      // Every name stays directly under its own ball, centered. Long names wrap to two lines. The text size follows the zoom a little.
      // Far out, the names of small notes fade away; a name that would sit on top of a more important one is skipped.
      const fs = Math.max(touchDevice ? 10 : 9, Math.min(20, 12.5 + 3.5 * Math.log2(k)));
      useFont(`500 ${fs}px ${C.font}`);
      const fade = Math.max(0, Math.min(1, (k - 0.1) / 0.1));
      const maxW = fs * 8.5;
      const wrapCache = {};
      const wrap = (text) => {
        if (wrapCache[text]) return wrapCache[text];
        let out;
        if (measure(text) <= maxW) out = [text];
        else {
          const words = text.split(' '); let l1 = '';
          while (words.length > 1 && measure((l1 ? l1 + ' ' : '') + words[0]) <= maxW) l1 += (l1 ? ' ' : '') + words.shift();
          let l2 = words.join(' ');
          if (!l1) { l1 = l2.slice(0, 14); l2 = l2.slice(14); }
          while (measure(l2) > maxW && l2.length > 2) l2 = l2.slice(0, -2) + '…';
          out = [l1, l2];
        }
        return (wrapCache[text] = out);
      };
      const boxes = cl.map((c) => ({ x0: c.box.x0, y0: c.box.y0, x1: c.box.x1, y1: c.box.y1 })), shown = [];
      labels.sort((a, b) => b.pri - a.pri || b.n.deg - a.n.deg);   // important names claim their space first
      for (const lb of labels) {
        if (lb.pri < 2 && fade <= 0) continue;
        const lines = wrap(lb.n.label);
        const w = Math.max(...lines.map(measure)), h = lines.length * (fs + 2);
        const b = { x0: lb.p.x - w / 2 - 2, y0: lb.p.y + lb.r + 1, x1: lb.p.x + w / 2 + 2, y1: lb.p.y + lb.r + h + 3 };
        if (b.x1 < 0 || b.x0 > W || b.y1 < 0 || b.y0 > H) continue;
        if (lb.pri < 2 && (hit(b, boxes.slice(0, cl.length)) || (k < 1.3 && hit(b, boxes)))) continue;
        boxes.push(b);
        shown.push({ lb, lines });
      }
      ctx.textAlign = 'center';
      ctx.lineJoin = 'round'; ctx.lineWidth = 3; ctx.strokeStyle = C.bg; ctx.fillStyle = C.text;
      for (let i = shown.length - 1; i >= 0; i--) {   // the focused name is drawn last, on top
        const { lb, lines } = shown[i];
        ctx.globalAlpha = lb.pri >= 2 ? 1 : 0.92 * fade;
        lines.forEach((t, j) => {
          const y = lb.p.y + lb.r + fs + 2 + j * (fs + 2);
          ctx.strokeText(t, lb.p.x, y);
          ctx.fillText(t, lb.p.x, y);
        });
      }
      // ---- Draw the folder names on top.
      useFont(`700 ${cfs}px ${C.font}`);
      for (const c of cl) {
        labelBoxes.push({ ci: c.ci, ...c.box });
        ctx.globalAlpha = 1;
        ctx.lineWidth = 4; ctx.strokeStyle = C.bg; ctx.strokeText(c.text, c.px, c.py);
        ctx.globalAlpha = 0.95; ctx.fillStyle = GraphColors.folderColor(clusters[c.ci]); ctx.fillText(c.text, c.px, c.py);
      }
      ctx.globalAlpha = 1;
      ui.setLevel((k / fitK) * 100);
    }

    function frame(ts) {
      raf = 0;
      const dt = lastTs ? Math.min(0.05, (ts - lastTs) / 1000) : 0.016;
      lastTs = ts;
      let more = false;
      // Animated zoom / pan: exponential ease in log-zoom, so every step feels the same at every zoom level.
      if (goal) {
        const t = reduce ? 1 : 1 - Math.exp(-dt / 0.075);
        const lk = Math.log(view.k), lg = Math.log(goal.k);
        const done = Math.abs(lg - lk) < 0.003;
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
      }
      // A note that was let go glides back to its place (eased, with a small overshoot at the start).
      for (const n of N) {
        if (!n.back || n === (drag && drag.node)) continue;
        const dx = n.hx - n.x, dy = n.hy - n.y;
        if (Math.hypot(dx, dy) < 0.4) { n.x = n.hx; n.y = n.hy; n.back = false; }
        else { n.x += dx * 0.16; n.y += dy * 0.16; more = true; }
        dirty = true;
      }
      if (dirty) { dirty = false; draw(); }
      if (more) kick(); else lastTs = 0;
    }
    function kick() { if (!raf) raf = requestAnimationFrame(frame); }

    // ----- view control -----
    function fitTarget() {
      const w = Math.max(60, bbox.x1 - bbox.x0) + 260, h = Math.max(60, bbox.y1 - bbox.y0) + 120;
      const k = Math.max(KMIN, Math.min(2, Math.min(W / w, (H - padB() - padT()) / h)));
      return { k, x: -((bbox.x0 + bbox.x1) / 2) * k, y: -((bbox.y0 + bbox.y1) / 2) * k + (padT() - padB()) / 2 };
    }
    function fit(animate = true) {
      if (!N.length) return;
      const t = fitTarget();
      fitK = t.k;
      if (animate && !reduce) goal = { ...t, anchor: null };
      else { goal = null; view.k = t.k; view.x = t.x; view.y = t.y; }
      dirty = true; kick();
    }
    function zoomAt(f, ax, ay) {
      touched = true;
      const k0 = goal ? goal.k : view.k, k1 = clampK(k0 * f);
      const wx = (ax - W / 2 - view.x) / view.k, wy = (ay - H / 2 - view.y) / view.k;
      goal = { k: k1, anchor: { ax, ay, wx, wy } };
      kick();
    }
    function panBy(dx, dy) {
      touched = true;
      const b = goal && !goal.anchor ? goal : view;
      goal = { k: goal ? goal.k : view.k, x: b.x + dx, y: b.y + dy, anchor: null };
      kick();
    }
    function focusCluster(ci) {
      const ms = members[ci];
      if (!ms.length) return;
      let x0 = 1e9, x1 = -1e9, y0 = 1e9, y1 = -1e9;
      for (const n of ms) { x0 = Math.min(x0, n.x); x1 = Math.max(x1, n.x); y0 = Math.min(y0, n.y); y1 = Math.max(y1, n.y); }
      const w = Math.max(120, x1 - x0) + 160, h = Math.max(120, y1 - y0) + 160;
      const k = clampK(Math.min(4, W / w, (H - padB() - padT()) / h));
      touched = true;
      goal = { k, x: -((x0 + x1) / 2) * k, y: -((y0 + y1) / 2) * k + (padT() - padB()) / 2, anchor: null };
      kick();
    }

    const pick = (x, y, fat) => {
      let best = null, bd = 1e9;
      for (const n of N) {
        const p = toScreen(n), d = Math.hypot(p.x - x, p.y - y), r = Math.max(radiusOf(n), fat ? 16 : 10);
        if (d < r + 4 && d < bd) { best = n; bd = d; }
      }
      return best;
    };
    const pickLabel = (x, y) => labelBoxes.find((b) => x >= b.x0 && x <= b.x1 && y >= b.y0 - 4 && y <= b.y1 + 4) || null;
    const local = (e) => { const r = canvas.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; };

    // ----- pointer input: mouse drag / touch drag = pan, two fingers = pinch + pan, tap = open -----
    // On a touch screen a finger that lands on a note and moves PANS the map (so scrolling around never grabs a note by accident);
    // hold still for a moment on a note to pick it up and drag it. A mouse picks the note up straight away.
    const pointers = new Map();
    let drag = null, moved = 0, pinch = null, lastTap = null, holdTimer = 0;
    const TAP = () => (touchDevice ? 10 : 6);
    const dropNode = () => { if (drag && drag.node) { drag.node.fixed = false; drag.node.back = true; kick(); } };
    canvas.addEventListener('pointerdown', (e) => {
      if (e.pointerType === 'mouse' && e.button !== 0) return;
      canvas.setPointerCapture(e.pointerId);
      const p = local(e);
      pointers.set(e.pointerId, p);
      moved = 0; goal = null; touched = true; clearTimeout(holdTimer);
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
      let n = pick(p.x, p.y, touch);
      if (n && pickLabel(p.x, p.y)) { const q = toScreen(n); if (Math.hypot(q.x - p.x, q.y - p.y) > radiusOf(n) + 3) n = null; }   // a folder name wins over a note that is only near
      drag = { node: n, touch, grab: !!n && !touch, pan: !n || touch, ox: p.x, oy: p.y, vx: view.x, vy: view.y };
      if (n && touch) {
        // Pending: pan if the finger moves, pick the note up if it stays put.
        holdTimer = setTimeout(() => {
          if (drag && drag.node === n && moved < 8 && pointers.size === 1) {
            drag.grab = true; drag.pan = false; n.fixed = true; n.back = false;
            if (navigator.vibrate) try { navigator.vibrate(12); } catch { /* not supported */ }
            hover = n; dirty = true; kick();
          }
        }, 380);
      } else if (n) n.fixed = true;
    });
    canvas.addEventListener('pointermove', (e) => {
      const p = local(e);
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
          if (moved >= (drag.touch ? 8 : 4) || drag.moving) { drag.moving = true; view.x = drag.vx + (p.x - drag.ox); view.y = drag.vy + (p.y - drag.oy); clampView(); }
        } else if (drag.grab && drag.node) {
          drag.node.back = false;
          drag.node.x = (p.x - W / 2 - view.x) / view.k; drag.node.y = (p.y - H / 2 - view.y) / view.k;
        }
        dirty = true; kick();
      } else if (e.pointerType === 'mouse') {
        let n = pick(p.x, p.y);
        const lab = pickLabel(p.x, p.y);
        if (n && lab) { const q = toScreen(n); if (Math.hypot(q.x - p.x, q.y - p.y) > radiusOf(n) + 3) n = null; }
        const onLabel = !n && !!lab;
        if (n !== hover) { hover = n; dirty = true; kick(); }
        canvas.classList.toggle('pointing', !!n || onLabel);
      }
    });
    const end = (e) => {
      const had = pointers.delete(e.pointerId);
      clearTimeout(holdTimer);
      if (pinch) {
        if (pointers.size < 2) {
          pinch = null;
          // The finger that stays down keeps panning, and never counts as a tap.
          const rest = [...pointers.values()][0];
          drag = rest ? { pan: true, touch: true, moving: true, ox: rest.x, oy: rest.y, vx: view.x, vy: view.y } : null;
          moved = 99;
        }
        return;
      }
      if (!had || !drag) return;
      const d = drag; drag = null;
      const p = local(e), isTap = e.type === 'pointerup' && moved < TAP();
      if (d.node) {
        d.node.fixed = false;
        if (isTap && !d.grab) onOpen(d.node.id);
        else { d.node.back = true; kick(); }
        if (d.touch) { hover = null; dirty = true; kick(); }
      } else if (isTap) {
        const lb = pickLabel(p.x, p.y);
        const now = performance.now();
        if (lb) { focusCluster(lb.ci); lastTap = null; }
        else if (lastTap && now - lastTap.t < 330 && Math.hypot(p.x - lastTap.x, p.y - lastTap.y) < 32) { zoomAt(2.6, p.x, p.y); lastTap = null; }
        else lastTap = { t: now, x: p.x, y: p.y };
      }
    };
    canvas.addEventListener('pointerup', end);
    canvas.addEventListener('pointercancel', end);
    canvas.addEventListener('pointerleave', (e) => { if (hover && e.pointerType === 'mouse') { hover = null; dirty = true; kick(); } });
    canvas.addEventListener('contextmenu', (e) => e.preventDefault());
    canvas.addEventListener('wheel', (e) => {
      e.preventDefault();
      const p = local(e);
      if (!e.ctrlKey && Math.abs(e.deltaX) > Math.abs(e.deltaY) * 1.5) { goal = null; touched = true; view.x -= e.deltaX; clampView(); dirty = true; kick(); return; }   // sideways trackpad swipe = pan
      zoomAt(GraphColors.wheelFactor(e), p.x, p.y);
    }, { passive: false });
    canvas.style.touchAction = 'none';

    // ----- controls: zoom pill, keyboard, hint line -----
    const api = {
      zoom(f) { zoomAt(f, W / 2, H / 2); },
      fit() { touched = false; fit(true); },
    };
    const ui = GraphColors.controls(host, api);
    const hintUi = GraphColors.hint(host, '2d');
    const stopKeys = GraphColors.keys(host, { zoom: api.zoom, fit: api.fit, pan: panBy });

    resize();
    layoutFixed();
    {
      let x0 = 1e9, x1 = -1e9, y0 = 1e9, y1 = -1e9;
      for (const n of N) { x0 = Math.min(x0, n.x); x1 = Math.max(x1, n.x); y0 = Math.min(y0, n.y); y1 = Math.max(y1, n.y); }
      bbox = { x0, x1, y0, y1 };
    }
    laidOut = true;
    fit(false);
    return {
      zoom(f) { api.zoom(f); },
      zoomIn() { api.zoom(1.5); },
      zoomOut() { api.zoom(1 / 1.5); },
      reset() { api.fit(); },
      fit() { api.fit(); },
      getZoom() { return view.k / fitK; },
      getScale() { return view.k; },
      refreshColors() { readColors(); dirty = true; kick(); },
      destroy() { cancelAnimationFrame(raf); clearTimeout(holdTimer); ro.disconnect(); stopKeys(); ui.destroy(); hintUi.destroy(); canvas.remove(); probe.remove(); },
    };
  }
  window.Graph = { mount };
})();
