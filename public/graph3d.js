'use strict';
// 3D note graph (three.js r187, vendored). Same mount(host, opts) contract as graph.js, plus a rich control API (see the object returned by mount()).
// Look: folders are flat spirals facing the camera (same layout every time, most linked note in the middle), each folder has a soft colored halo,
// notes are shaded balls (one instanced draw call), names are crisp sprites under the ball with screen-space collision culling.
// Feel: every camera move is eased (fly-to, damped orbit with inertia, cursor-anchored dolly), hover/selection/filter/search all animate.
// Rendering only happens while something changes (dirty flag), pixel ratio is capped at 2 and lowered automatically when frames get slow.
(function () {
  let THREE = null;
  let loading = null;
  const loadThree = () => loading || (loading = import('/vendor/three.module.js').then((m) => (THREE = m)));

  const cssVar = (name, fallback) => getComputedStyle(document.documentElement).getPropertyValue(name).trim() || fallback;
  const tidy = (x) => x.replace(/^\d+_/, '').replace(/^_+/, '').replace(/_/g, ' ').trim();
  const lastName = (dir) => tidy(dir.split('/').pop());
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const lerp = (a, b, t) => a + (b - a) * t;
  const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
  const easeIO = (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
  const easeBack = (t) => { const c1 = 1.9, c3 = c1 + 1; return 1 + c3 * Math.pow(t - 1, 3) + c1 * Math.pow(t - 1, 2); };
  const wrapPi = (d) => { while (d > Math.PI) d -= 2 * Math.PI; while (d < -Math.PI) d += 2 * Math.PI; return d; };
  const areaOf = (p) => (p.includes('/') ? p.split('/')[0] : '');
  const GC = () => window.GraphColors || {};
  // Two folders with the same name (Hearth/Reference, Oxide/Reference) get their parent's name in front.
  const makeClusterName = (all) => {
    const dupes = new Set(all.filter((c, i) => c && all.some((d, j) => j !== i && d && lastName(d) === lastName(c))).map(lastName));
    return (dir) => {
      if (!dir) return 'Start';
      const parts = dir.split('/');
      return dupes.has(lastName(dir)) && parts.length > 1 ? tidy(parts[parts.length - 2]) + ' / ' + lastName(dir) : lastName(dir);
    };
  };

  let glChecked = null;
  const webglOk = () => {
    if (glChecked !== null) return glChecked;
    try {
      const c = document.createElement('canvas');
      const gl = c.getContext('webgl2');
      glChecked = !!gl;
      if (gl) { const x = gl.getExtension('WEBGL_lose_context'); if (x) x.loseContext(); }
    } catch { glChecked = false; }
    return glChecked;
  };

  // One shaded ball per instance: billboard quad, soft radial shading, anti-aliased edge, optional glow ring, depth cue.
  const BALL_VERT = `
    attribute vec3 aPos; attribute vec3 aCol; attribute float aSize; attribute float aAlpha; attribute float aGlow;
    uniform float uFogNear; uniform float uFogFar; uniform float uFogMin;
    varying vec2 vUv; varying vec3 vCol; varying float vAlpha; varying float vGlow;
    void main() {
      vec4 mv = modelViewMatrix * vec4(aPos, 1.0);
      float R = 1.7;
      mv.xy += position.xy * aSize * R;
      gl_Position = projectionMatrix * mv;
      vUv = position.xy * R; vCol = aCol; vGlow = aGlow;
      vAlpha = aAlpha * mix(1.0, uFogMin, smoothstep(uFogNear, uFogFar, -mv.z));
    }`;
  const BALL_FRAG = `
    varying vec2 vUv; varying vec3 vCol; varying float vAlpha; varying float vGlow;
    void main() {
      float r = length(vUv);
      float aa = max(fwidth(r) * 1.1, 0.02);
      float disc = 1.0 - smoothstep(1.0 - aa, 1.0, r);
      float light = clamp(1.0 - length(vUv - vec2(-0.32, 0.38)) / 1.4, 0.0, 1.0);
      vec3 c = vCol * (0.7 + 0.46 * light) + vec3(0.14) * pow(light, 3.0);
      c *= mix(1.0, 0.8, smoothstep(0.68, 1.0, r));
      float g = vGlow * 0.6 * pow(1.0 - smoothstep(1.0, 1.7, r), 2.0) * (1.0 - disc);
      float a = max(disc, g) * vAlpha;
      if (a < 0.004) discard;
      gl_FragColor = vec4(mix(vCol, c, disc), a);
      #include <tonemapping_fragment>
      #include <colorspace_fragment>
    }`;

  function mount(host, opts) {
    if (!webglOk()) { const e = new Error('The 3D view needs WebGL, which is not available on this device'); e.noWebGL = true; throw e; }
    const { edges, label, onOpen, current } = opts;
    const onChange = typeof opts.onChange === 'function' ? opts.onChange : null;
    // Same layout every time: fixed node order and a seeded random generator.
    const nodes = [...opts.nodes].sort((a, b) => (a.p < b.p ? -1 : a.p > b.p ? 1 : 0));
    const state = { destroyed: false, raf: 0, api: null };
    // Settings that can be set before three.js has finished loading.
    const S = { filter: null, search: '', labelMode: 'auto', linksVisible: true, selected: null, autoTour: false, view: 'front', zoomPercent: 100 };
    const queue = [];
    const wrap = document.createElement('div');
    wrap.className = 'graph3d';
    wrap.style.cssText = 'position:absolute;inset:0;';
    host.appendChild(wrap);

    loadThree().then(() => { if (!state.destroyed) { state.api = build(); queue.splice(0).forEach(([n, a]) => state.api && state.api[n](...a)); } }).catch((err) => {
      console.error('3D graph failed:', err);
      wrap.innerHTML = '<p class="empty">Could not show the 3D view: ' + String(err && err.message || err).replace(/[<>&]/g, '') + '</p>';
    });

    function build() {
      const N = nodes.length;
      const idx = new Map(nodes.map((n, i) => [n.p, i]));
      const deg = new Array(N).fill(0);
      const links = [];
      for (const [a, b] of edges) {
        const ia = idx.get(a), ib = idx.get(b);
        if (ia === undefined || ib === undefined || ia === ib) continue;
        links.push([ia, ib]); deg[ia]++; deg[ib]++;
      }
      const L = links.length;
      const adj = nodes.map(() => new Set());
      for (const [a, b] of links) { adj[a].add(b); adj[b].add(a); }

      // Folders (clusters): the note's folder path; one fixed color each.
      const topOf = (p) => (p.includes('/') ? p.slice(0, p.lastIndexOf('/')) : '');
      const clusters = [...new Set(nodes.map((n) => topOf(n.p)))];
      const C = clusters.length;
      const folderHex = (c) => (GC().folderColor ? GC().folderColor(c) : '#7aa2f7');
      const colorOfCluster = clusters.map((c) => new THREE.Color(folderHex(c)));
      const clusterOf = nodes.map((n) => topOf(n.p));
      const clusterIndex = new Map(clusters.map((c, i) => [c, i]));
      const cl = clusterOf.map((c) => clusterIndex.get(c));
      const clusterName = makeClusterName(clusters);
      const areaKeys = [...new Set(nodes.map((n) => areaOf(n.p)))].sort();
      const clArea = clusters.map((c) => areaOf(c ? c + '/x' : 'x'));
      const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
      const touchDevice = GC().isTouch ? GC().isTouch() : (matchMedia('(pointer: coarse)').matches || 'ontouchstart' in window);
      const padsOf = (w) => (GC().pads ? GC().pads(w) : { top: 30, bottom: 30 });

      // ---------- renderer / scene ----------
      const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, powerPreference: 'high-performance' });
      let pr = Math.min(window.devicePixelRatio || 1, 1.5);   // 2x costs far too much fill on phones
      const PR0 = pr;
      renderer.setPixelRatio(pr);
      renderer.setClearColor(0x000000, 0);
      wrap.appendChild(renderer.domElement);
      const el = renderer.domElement;
      el.style.touchAction = 'none';
      el.style.width = '100%'; el.style.height = '100%';
      el.style.outline = 'none'; el.style.display = 'block'; el.style.cursor = 'grab';
      el.tabIndex = 0;
      el.setAttribute('role', 'application');
      el.setAttribute('aria-label', 'Graph of your notes. Tab moves between notes, Enter opens the selected note, plus and minus zoom, arrows move.');
      const scene = new THREE.Scene();
      const camera = new THREE.PerspectiveCamera(50, 1, 0.1, 30000);
      const tanH = Math.tan((camera.fov * Math.PI) / 360);
      const maxAniso = Math.min(4, renderer.capabilities.getMaxAnisotropy ? renderer.capabilities.getMaxAnisotropy() : 1);
      const V3 = THREE.Vector3;
      const phone = (wrap.clientWidth || 800) < 600;
      const SC = phone ? 1.3 : 1;   // bigger balls on phones

      // ---------- theme ----------
      const col = { bg: new THREE.Color(), text: new THREE.Color(), muted: new THREE.Color(), accent: new THREE.Color(), bgCss: '#111214', textCss: '#ececee', light: false };
      const readTheme = () => {
        col.bgCss = cssVar('--bg', '#111214'); col.textCss = cssVar('--text', '#ececee');
        col.bg.set(col.bgCss); col.text.set(col.textCss); col.muted.set(cssVar('--muted', '#9b9da5')); col.accent.set(cssVar('--accent', '#7aa2f7'));
        const hsl = {}; col.bg.getHSL(hsl); col.light = hsl.l > 0.55;
      };
      readTheme();

      // ---------- layout state ----------
      const pos = nodes.map(() => new V3());
      const home = nodes.map(() => new V3());
      const bz = new Float32Array(N);      // small depth jitter inside a folder
      const lz = new Float32Array(N);      // depth layer of the note's area (spread out in the top / side / iso views)
      const bs = new Float32Array(N);      // ball radius in world units
      for (let i = 0; i < N; i++) bs[i] = (1.8 + Math.min(3.2, Math.sqrt(deg[i]) * 0.8)) * SC;
      let spread = 1, spreadT = 1;
      const LAYER = 10;

      // Fixed, tidy layout (the same every time): each folder is a flat spiral facing the camera (most linked note in the middle),
      // and the folders sit on a flat disc around the largest folder.
      const members = clusters.map((c, ci) => nodes.map((n, i) => i).filter((i) => cl[i] === ci).sort((a, b) => deg[b] - deg[a] || (a - b)));
      const clOrder = clusters.map((c, ci) => ci).sort((a, b) => members[b].length - members[a].length || (a - b));
      const rad = members.map((m) => 9 + 26 * Math.sqrt(Math.max(1, m.length - 0.5)) * 0.98);
      // A flat "table": every area has its own fixed spot on a ring, its folders packed together, notes lying flat.
      const areaAngle = {};
      (function layout3d() {
        const GOLD = Math.PI * (3 - Math.sqrt(5));
        const SPACE = 26;
        const RANK = ['00_System', '01_Personal', '02_Design_Rules', '03_Ideas', '04_Projects', '05_School', '06_Memories'];
        const rk = (k) => { const i = RANK.indexOf(k); return i < 0 ? 99 : i; };
        const groups = areaKeys.map((key) => {
          const list = clOrder.filter((ci) => clArea[ci] === key);
          const at = new Map(), done = [];
          list.forEach((ci, n) => {
            let x = 0, z = 0;
            for (let t = 0; n && t < 4000; t++) {
              const r = 2 + t * 0.7, q = t * 0.55; x = Math.cos(q) * r; z = Math.sin(q) * r * 0.8;
              if (done.every((o) => Math.hypot(at.get(o)[0] - x, at.get(o)[1] - z) > rad[o] + rad[ci] + 8)) break;
            }
            at.set(ci, [x, z]); done.push(ci);
          });
          let R = 0; for (const ci of list) R = Math.max(R, Math.hypot(...at.get(ci)) + rad[ci]);
          return { key, at, R };
        });
        const ring = groups.filter((g) => g.key !== '').sort((a, b) => rk(a.key) - rk(b.key));
        const gap = 26;
        const around = ring.reduce((t, g) => t + 2 * g.R + gap, 0);
        const RR = Math.max(around / (2 * Math.PI), Math.max(0, ...ring.map((g) => g.R)) + 34);
        let acc = 0;
        ring.forEach((g) => { const share = (2 * g.R + gap) / around; g.a = (acc + share / 2) * Math.PI * 2; acc += share; });
        for (const g of groups) {
          // Tall (phone) screens get a narrow, deep ring so the overview fills the screen.
          const tall = (wrap.clientWidth || window.innerWidth) < (wrap.clientHeight || window.innerHeight) * 0.8;
          const gx = g.key === '' ? 0 : Math.sin(g.a) * RR * (tall ? 0.62 : 1), gz = g.key === '' ? 0 : Math.cos(g.a) * RR * (tall ? 1.7 : 1);
          areaAngle[g.key] = g.key === '' ? 0 : g.a;
          for (const [ci, [dx, dz]] of g.at) {
            members[ci].forEach((i, k) => {
              const rr = SPACE * Math.sqrt(k), q = k * GOLD;
              lz[i] = 0; bz[i] = 0;
              pos[i].set(gx + dx + Math.cos(q) * rr, k === 0 ? 5 : 0, gz + dz + Math.sin(q) * rr);
            });
          }
        }
      })();
      for (let i = 0; i < N; i++) home[i].copy(pos[i]);
      // Folder geometry (halo center and radius), recomputed when the layers move apart.
      const cen = clusters.map(() => new V3());
      const haloR = new Float32Array(C);
      const computeCenters = () => {
        for (let c = 0; c < C; c++) {
          const m = members[c]; cen[c].set(0, 0, 0);
          for (const i of m) cen[c].add(home[i]);
          cen[c].divideScalar(Math.max(1, m.length));
        }
      };
      computeCenters();
      for (let c = 0; c < C; c++) { let r = 0; for (const i of members[c]) r = Math.max(r, home[i].distanceTo(cen[c]) + bs[i]); haloR[c] = r + 7; }
      let vaultR = 50;
      for (let i = 0; i < N; i++) vaultR = Math.max(vaultR, home[i].length());

      // ---------- balls (one instanced draw call) ----------
      const quad = new THREE.InstancedBufferGeometry();
      quad.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0], 3));
      quad.setIndex([0, 1, 2, 0, 2, 3]);
      const aPos = new Float32Array(N * 3), aCol = new Float32Array(N * 3), aSize = new Float32Array(N), aAlpha = new Float32Array(N), aGlow = new Float32Array(N);
      const mkAttr = (arr, n) => { const a = new THREE.InstancedBufferAttribute(arr, n); a.setUsage(THREE.DynamicDrawUsage); return a; };
      const attrs = { aPos: mkAttr(aPos, 3), aCol: mkAttr(aCol, 3), aSize: mkAttr(aSize, 1), aAlpha: mkAttr(aAlpha, 1), aGlow: mkAttr(aGlow, 1) };
      for (const k in attrs) quad.setAttribute(k, attrs[k]);
      quad.instanceCount = N;
      const ballMat = new THREE.ShaderMaterial({
        vertexShader: BALL_VERT, fragmentShader: BALL_FRAG, transparent: true, depthTest: false, depthWrite: false,
        uniforms: { uFogNear: { value: 100 }, uFogFar: { value: 400 }, uFogMin: { value: 0.45 } },
      });
      const balls = new THREE.Mesh(quad, ballMat);
      balls.frustumCulled = false; balls.renderOrder = 0;
      scene.add(balls);

      // ---------- links ----------
      const lineGeo = new THREE.BufferGeometry();
      const linePos = new Float32Array(Math.max(1, L) * 6), lineCol = new Float32Array(Math.max(1, L) * 6);
      lineGeo.setAttribute('position', new THREE.BufferAttribute(linePos, 3).setUsage(THREE.DynamicDrawUsage));
      lineGeo.setAttribute('color', new THREE.BufferAttribute(lineCol, 3).setUsage(THREE.DynamicDrawUsage));
      lineGeo.setDrawRange(0, L * 2);
      const lineMat = new THREE.LineBasicMaterial({ vertexColors: true, transparent: true, opacity: 0.4, depthTest: false, depthWrite: false });
      scene.fog = new THREE.Fog(col.bg.getHex(), 100, 400);
      const lines = new THREE.LineSegments(lineGeo, lineMat);
      lines.frustumCulled = false; lines.renderOrder = -5;
      scene.add(lines);
      const lenF = new Float32Array(Math.max(1, L)).fill(1);
      const linkTint = links.map(([a, b]) => new THREE.Color().copy(colorOfCluster[cl[a]]).lerp(colorOfCluster[cl[b]], 0.5));
      let maxDeg = 1; for (let i = 0; i < N; i++) maxDeg = Math.max(maxDeg, deg[i]);
      const hiGeo = new THREE.BufferGeometry();
      const hiPos = new Float32Array(maxDeg * 6);
      hiGeo.setAttribute('position', new THREE.BufferAttribute(hiPos, 3).setUsage(THREE.DynamicDrawUsage));
      hiGeo.setDrawRange(0, 0);
      const hiMat = new THREE.LineBasicMaterial({ color: col.text, transparent: true, opacity: 0, depthTest: false, depthWrite: false, fog: false });
      const hiLines = new THREE.LineSegments(hiGeo, hiMat);
      hiLines.frustumCulled = false; hiLines.renderOrder = -4; hiLines.visible = false;
      scene.add(hiLines);

      // ---------- leader lines for names that had to move away from their ball ----------
      const leadGeo = new THREE.BufferGeometry();
      const leadPos = new Float32Array(N * 6), leadCol = new Float32Array(N * 6);
      leadGeo.setAttribute('position', new THREE.BufferAttribute(leadPos, 3).setUsage(THREE.DynamicDrawUsage));
      leadGeo.setAttribute('color', new THREE.BufferAttribute(leadCol, 3).setUsage(THREE.DynamicDrawUsage));
      leadGeo.setDrawRange(0, 0);
      const leadMat = new THREE.LineBasicMaterial({ vertexColors: true, depthTest: false, depthWrite: false, fog: false });
      const leadLines = new THREE.LineSegments(leadGeo, leadMat);
      leadLines.frustumCulled = false; leadLines.renderOrder = 9; leadLines.visible = false;
      scene.add(leadLines);

      // ---------- sprites: halos, rings ----------
      const mkTex = (size, draw) => {
        const c = document.createElement('canvas'); c.width = c.height = size;
        draw(c.getContext('2d'), size);
        const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = maxAniso; return t;
      };
      const haloTex = mkTex(128, (g, s) => {
        const gr = g.createRadialGradient(s / 2, s / 2, 0, s / 2, s / 2, s / 2);
        gr.addColorStop(0, 'rgba(255,255,255,0.95)'); gr.addColorStop(0.55, 'rgba(255,255,255,0.8)'); gr.addColorStop(0.82, 'rgba(255,255,255,0.36)'); gr.addColorStop(1, 'rgba(255,255,255,0)');
        g.fillStyle = gr; g.fillRect(0, 0, s, s);
      });
      const ringTex = mkTex(192, (g, s) => {
        g.strokeStyle = '#fff'; g.lineWidth = 9; g.beginPath(); g.arc(s / 2, s / 2, s / 2 - 12, 0, Math.PI * 2); g.stroke();
        g.strokeStyle = 'rgba(255,255,255,0.28)'; g.lineWidth = 6; g.beginPath(); g.arc(s / 2, s / 2, s / 2 - 5, 0, Math.PI * 2); g.stroke();
      });
      const haloMats = [], halos = clusters.map((c, ci) => {
        const m = new THREE.SpriteMaterial({ map: haloTex, color: colorOfCluster[ci], transparent: true, opacity: 0, depthTest: false, depthWrite: false, fog: false });
        haloMats.push(m);
        const sp = new THREE.Sprite(m); sp.renderOrder = -10; sp.frustumCulled = false; sp.visible = false;
        scene.add(sp); return sp;
      });
      const mkRing = (color, order) => {
        const m = new THREE.SpriteMaterial({ map: ringTex, color, transparent: true, opacity: 0, depthTest: false, depthWrite: false, fog: false });
        const sp = new THREE.Sprite(m); sp.renderOrder = order; sp.visible = false; sp.frustumCulled = false; scene.add(sp); return sp;
      };
      const curIdx = current ? idx.get(current) : undefined;
      const curRing = curIdx !== undefined ? mkRing(col.accent, 5) : null;
      const selRing = mkRing(col.text, 6);

      // ---------- text labels (lazy, crisp, mipmapped) ----------
      const FN = Math.ceil(14 * PR0), FF = Math.ceil(24 * PR0);   // font px in the texture: 1:1 at the biggest size we ever show
      const mctx = document.createElement('canvas').getContext('2d');
      const fontOf = (F, bold) => `${bold ? 700 : 600} ${F}px system-ui, -apple-system, "Segoe UI", Roboto, sans-serif`;
      // Long note names wrap to two lines, so they take half the width and fit between neighbours.
      const splitName = (text) => {
        if (text.length <= 15 || !text.includes(' ')) return [text];
        const words = text.split(' ');
        let best = null;
        for (let k = 1; k < words.length; k++) {
          const a = words.slice(0, k).join(' '), b = words.slice(k).join(' ');
          const sc = Math.max(a.length, b.length);
          if (!best || sc < best.sc) best = { sc, l: [a, b] };
        }
        return best.l;
      };
      const makeLabel = (text, kind) => {
        const F = kind === 'f' ? FF : FN, bold = kind === 'f';
        mctx.font = fontOf(F, bold);
        const lines = kind === 'f' ? [text] : splitName(text);
        let tw = 0; for (const ln of lines) tw = Math.max(tw, mctx.measureText(ln).width);
        const w = Math.ceil(tw + F * 0.7), lh = Math.ceil(F * 1.4), h = lh * lines.length;
        return { text, lines, kind, F, bold, w, h, lh, aspect: w / h, nl: lines.length, dx: 0, sp: null, a: 0, ta: 0, used: 0, hex: null };
      };
      const nodeLabels = nodes.map((n) => {
        const title = label ? label(n.p) : n.p;
        const name = String(title).split('/').pop().replace(/\.md$/i, '');
        const l = makeLabel(name.length > 44 ? name.slice(0, 43) + '…' : name, 'n');
        l.title = String(title); return l;
      });
      const folderLabels = clusters.map((c) => makeLabel(clusterName(c), 'f'));
      let liveTex = 0;
      const makeTex = (lb, ci) => {
        const c = document.createElement('canvas'); c.width = lb.w; c.height = lb.h;
        const g = c.getContext('2d');
        g.font = fontOf(lb.F, lb.bold); g.textAlign = 'center'; g.textBaseline = 'middle'; g.lineJoin = 'round';
        g.lineWidth = lb.F * 0.2; g.strokeStyle = col.bgCss; g.globalAlpha = 0.85; const yAt = (j) => lb.lh * (j + 0.5) + lb.F * 0.04;
        lb.lines.forEach((ln, j) => g.strokeText(ln, lb.w / 2, yAt(j)));
        g.globalAlpha = 1;
        if (lb.kind === 'f') { const cc = colorOfCluster[ci].clone(); if (col.light) cc.offsetHSL(0, 0.05, -0.2); g.fillStyle = '#' + cc.getHexString(THREE.SRGBColorSpace); } else g.fillStyle = col.textCss;
        lb.lines.forEach((ln, j) => g.fillText(ln, lb.w / 2, yAt(j)));
        const tex = new THREE.CanvasTexture(c);
        tex.colorSpace = THREE.SRGBColorSpace; tex.anisotropy = maxAniso; tex.generateMipmaps = true;
        tex.minFilter = THREE.LinearMipmapLinearFilter; tex.magFilter = THREE.LinearFilter;
        return tex;
      };
      const buildSprite = (lb, ci) => {
        const m = new THREE.SpriteMaterial({ map: makeTex(lb, ci), transparent: true, opacity: 0, depthTest: false, depthWrite: false, fog: false });
        const sp = new THREE.Sprite(m); sp.renderOrder = lb.kind === 'f' ? 11 : 10; sp.frustumCulled = false; sp.visible = false;
        scene.add(sp); lb.sp = sp; liveTex++;
        return sp;
      };
      const recolorSprite = (lb, ci) => { if (!lb.sp) return; const old = lb.sp.material.map; lb.sp.material.map = makeTex(lb, ci); lb.sp.material.needsUpdate = true; old.dispose(); };
      const dropSprite = (lb) => { if (!lb.sp) return; scene.remove(lb.sp); lb.sp.material.map.dispose(); lb.sp.material.dispose(); lb.sp = null; lb.a = 0; liveTex--; };

      // ---------- camera ----------
      const cam = { yaw: 0, pitch: 0.9, dist: 320, target: new V3() };
      const HOME = { yaw: 0, pitch: (host.clientWidth || window.innerWidth) < (host.clientHeight || window.innerHeight) * 0.8 ? 1.2 : 0.9 };
      const PMIN = 0.35, PMAX = 1.45;   // always look down at the table: never upside down
      const VIEWS = { front: { yaw: 0, pitch: 0.9, spread: 1 }, top: { yaw: 0, pitch: 1.45, spread: 1 }, side: { yaw: Math.PI / 2, pitch: 0.55, spread: 1 }, iso: { yaw: Math.PI / 4, pitch: 0.7, spread: 1 } };
      const DMIN = 4;
      let DMAX = 2500, fitDist = 320;
      const camPos = new V3(), dirV = new V3(0, 0, 1), rightV = new V3(1, 0, 0), upV = new V3(0, 1, 0), fwdV = new V3(0, 0, -1);
      const basisOf = (yaw, pitch, out) => {
        const cp = Math.cos(pitch);
        out.dir.set(cp * Math.sin(yaw), Math.sin(pitch), cp * Math.cos(yaw));
        out.right.set(Math.cos(yaw), 0, -Math.sin(yaw));
        out.up.crossVectors(out.dir, out.right);
        return out;
      };
      const _b = { dir: new V3(), right: new V3(), up: new V3() };
      let W = 300, H = 300;
      const place = () => {
        basisOf(cam.yaw, cam.pitch, { dir: dirV, right: rightV, up: upV });
        fwdV.copy(dirV).negate();
        camPos.copy(cam.target).addScaledVector(dirV, cam.dist);
        camera.position.copy(camPos);
        camera.lookAt(cam.target);
        camera.updateMatrixWorld();
      };
      const clampD = (d) => Math.max(DMIN, Math.min(DMAX, d));
      const ppuAt = (zv) => H / (2 * Math.max(0.01, zv) * tanH);   // screen px per world unit at view depth zv
      const resize = () => {
        W = wrap.clientWidth || 300; H = wrap.clientHeight || 300;
        renderer.setSize(W, H, false);
        camera.aspect = W / H; camera.updateProjectionMatrix();
      };

      // ---------- per-node animated state ----------
      const op = new Float32Array(N).fill(1), opT = new Float32Array(N).fill(1);
      const hv = new Float32Array(N), hvT = new Float32Array(N);
      const gl = new Float32Array(N), glT = new Float32Array(N);
      const cv = new Float32Array(C).fill(1), cvT = new Float32Array(C).fill(1);
      const pinned = new Array(N).fill(false), homing = new Array(N).fill(false);
      const scrX = new Float32Array(N), scrY = new Float32Array(N), zvA = new Float32Array(N), rPx = new Float32Array(N);
      const order = Array.from({ length: N }, (_, i) => i);
      let selected = -1, hoverIdx = -1, dragIdx = -1;
      let filterVis = new Array(C).fill(true);
      let matches = null;       // null = no search, else Uint8Array
      let matchCount = N;
      let hlIdx = -1, fAmt = 0;
      const entDelay = new Float32Array(N);
      clOrder.forEach((ci, rank) => { const d = (rank / Math.max(1, C - 1)) * 400; for (const i of members[ci]) entDelay[i] = d; });
      let t0 = performance.now();
      let entering = !reduce;
      let renderDirty = true, lastTs = 0, linkPosDirty = true, linkColDirty = true;
      let pulseUntil = performance.now() + 9000;
      const kick = () => { renderDirty = true; if (!state.raf && !state.destroyed) state.raf = requestAnimationFrame(loop); };
      const poke = () => { pulseUntil = performance.now() + 8000; kick(); };

      const focusNow = () => (dragIdx >= 0 ? dragIdx : hoverIdx >= 0 ? hoverIdx : selected);
      const retarget = () => {
        const f = focusNow();
        const nb = f >= 0 ? adj[f] : null;
        const strong = dragIdx >= 0 || hoverIdx >= 0;
        for (let i = 0; i < N; i++) {
          let t = filterVis[cl[i]] ? 1 : 0;
          if (matches) t *= matches[i] ? 1 : 0.2;
          if (nb && !(i === f || nb.has(i))) t *= strong ? 0.34 : 0.45;
          opT[i] = t;
          glT[i] = i === selected ? 1 : i === hoverIdx || i === dragIdx ? 0.85 : nb && nb.has(i) ? 0.4 : 0;
          hvT[i] = i === hoverIdx || i === dragIdx ? 1 : i === selected ? 0.5 : 0;
        }
        for (let c = 0; c < C; c++) cvT[c] = filterVis[c] ? 1 : 0;
        if (f >= 0) hlIdx = f;
        kick();
      };

      // ---------- change notifications ----------
      const getState = () => ({
        zoomPercent: S.zoomPercent, mode: '3d', selected: S.selected, labelMode: S.labelMode, linksVisible: S.linksVisible,
        filter: S.filter ? [...S.filter] : null, search: S.search, autoTour: S.autoTour, view: S.view,
      });
      const clearView = () => { if (S.view) { S.view = null; emit(true); } };
      let lastPct = -1, lastEmit = 0;
      const emit = (force, throttle) => {
        const pct = Math.round((fitDist / cam.dist) * 100);
        S.zoomPercent = pct;
        if (!onChange) return;
        const now = performance.now();
        if (!force && pct === lastPct) return;
        if (throttle && now - lastEmit < 70) return;
        lastPct = pct; lastEmit = now;
        try { onChange(getState()); } catch (e) { console.warn('graph onChange failed', e); }
      };

      // ---------- camera motion: fly-to (timed, eased), chase (wheel zoom), inertia ----------
      let fly = null, goal = null;
      const vel = { yaw: 0, pitch: 0, px: 0, py: 0 };
      let touched = false;
      const cur = () => ({ yaw: cam.yaw, pitch: cam.pitch, dist: cam.dist, target: cam.target.clone() });
      const applyPose = (p) => { cam.yaw = p.yaw; cam.pitch = p.pitch; cam.dist = p.dist; cam.target.copy(p.target); };
      function flyTo(to, o = {}) {
        const base = fly ? fly.to : cur();
        const t = { yaw: to.yaw !== undefined ? to.yaw : base.yaw, pitch: clamp(to.pitch !== undefined ? to.pitch : base.pitch, PMIN, PMAX), dist: clampD(to.dist !== undefined ? to.dist : base.dist), target: (to.target || base.target).clone() };
        goal = null; vel.yaw = vel.pitch = vel.px = vel.py = 0;
        if (reduce || o.instant) { fly = null; applyPose(t); place(); kick(); return; }
        const from = cur();
        const dYaw = wrapPi(t.yaw - from.yaw); t.yaw = from.yaw + dYaw;
        const travel = from.target.distanceTo(t.target) / Math.max(from.dist, t.dist);
        const mag = Math.abs(Math.log(t.dist / from.dist)) + travel + Math.abs(dYaw) * 0.6 + Math.abs(t.pitch - from.pitch) * 0.6;
        const dur = o.dur || clamp(420 + 340 * mag, 480, 1400);
        fly = { t0: performance.now(), dur, from, to: t, arc: Math.min(0.5, travel * 0.25), done: o.done };
        kick();
      }
      const cancelMotion = () => { fly = null; goal = null; vel.yaw = vel.pitch = vel.px = vel.py = 0; };
      const stepCamera = (now, dt) => {
        let more = false;
        if (fly) {
          const u = clamp((now - fly.t0) / fly.dur, 0, 1), e = easeIO(u);
          cam.yaw = lerp(fly.from.yaw, fly.to.yaw, e); cam.pitch = lerp(fly.from.pitch, fly.to.pitch, e);
          cam.dist = Math.exp(lerp(Math.log(fly.from.dist), Math.log(fly.to.dist), e) + fly.arc * Math.sin(Math.PI * e));
          cam.target.lerpVectors(fly.from.target, fly.to.target, e);
          if (u >= 1) { const d = fly.done; applyPose(fly.to); fly = null; if (d) d(); } else more = true;
          return true;
        }
        if (goal) {
          const t = 1 - Math.exp(-dt / 0.085);
          const lg = Math.log(goal.dist), ld = Math.log(cam.dist);
          const doneD = Math.abs(lg - ld) < 0.002;
          cam.dist = doneD ? goal.dist : Math.exp(ld + (lg - ld) * t);
          cam.target.copy(goal.C).addScaledVector(goal.anchor, -cam.dist);
          if (doneD) goal = null; else more = true;
        }
        if (Math.abs(vel.yaw) > 0.01 || Math.abs(vel.pitch) > 0.01) {
          cam.yaw += vel.yaw * dt; cam.pitch = clamp(cam.pitch + vel.pitch * dt, PMIN, PMAX);
          const k = Math.exp(-dt * 3.4); vel.yaw *= k; vel.pitch *= k; more = true;
        } else { vel.yaw = vel.pitch = 0; }
        if (Math.abs(vel.px) > 4 || Math.abs(vel.py) > 4) {
          panPx(vel.px * dt, vel.py * dt);
          const k = Math.exp(-dt * 4.2); vel.px *= k; vel.py *= k; more = true;
        } else { vel.px = vel.py = 0; }
        return more;
      };
      const anchorVec = (nx, ny) => new V3().addScaledVector(rightV, nx * (camera.aspect || 1) * tanH).addScaledVector(upV, ny * tanH);
      const ndc = (x, y) => { const r = el.getBoundingClientRect(); return [((x - r.left) / r.width) * 2 - 1, -((y - r.top) / r.height) * 2 + 1]; };
      const zoomAt = (f, nx, ny) => {
        touched = true; fly = null; stopTour();
        const d1 = clampD((goal ? goal.dist : cam.dist) / f);
        const a = anchorVec(nx, ny);
        goal = { dist: d1, anchor: a, C: cam.target.clone().addScaledVector(a, cam.dist) };
        poke();
      };
      const zoomNow = (dNew, nx, ny) => {   // immediate (pinch)
        const a = anchorVec(nx, ny), d1 = clampD(dNew);
        cam.target.addScaledVector(a, cam.dist - d1); cam.dist = d1;
      };
      function panPx(dx, dy) {
        const w = 1 / ppuAt(cam.dist);
        cam.target.addScaledVector(rightV, -dx * w).addScaledVector(upV, dy * w);
      }

      // ---------- framing ----------
      // Pose that frames the given notes (and their names, and optionally the folder names) inside the free part of the screen.
      function poseFor(ids, yaw, pitch, o = {}) {
        const sp = o.spread !== undefined ? o.spread : spread;
        const pd = padsOf(W), padT = pd.top, padB = pd.bottom;
        const hwPx = Math.max(40, (W - (pd.left || 0)) / 2 - 14), huPx = Math.max(60, (H - padT - padB) / 2 - 8);
        const b = basisOf(yaw, pitch, _b);
        if (!ids.length) ids = order.slice();
        const X = [], Y = [], Z = [];
        let zc = 0;
        for (const i of ids) {
          const p = pos[i];
          const z = p.z + lz[i] * (sp - spread);
          X.push(p.x * b.right.x + p.y * b.right.y + z * b.right.z);
          Y.push(p.x * b.up.x + p.y * b.up.y + z * b.up.z);
          const zz = p.x * b.dir.x + p.y * b.dir.y + z * b.dir.z; Z.push(zz); zc += zz;
        }
        zc /= ids.length;
        const cset = new Set(ids.map((i) => cl[i]));
        const cX = {}, cY = {}, cZ = {};
        ids.forEach((i, k) => { const c = cl[i]; if (cY[c] === undefined || Y[k] > cY[c]) { cY[c] = Y[k]; cX[c] = X[k]; cZ[c] = Z[k]; } });
        let d = 200, cx = 0, cy = 0, fsN = 11;
        for (let pass = 0; pass < 3; pass++) {
          const ppu = ppuAt(d), wl = (px) => px / ppu;
          const items = [];
          ids.forEach((i, k) => {
            const r = bs[i], lh = wl(fsN * 1.3 * nodeLabels[i].nl), lw = (nodeLabels[i].aspect * lh) * 0.5;
            items.push([X[k] - Math.max(lw, r), Y[k] - r - lh - wl(2), X[k] + Math.max(lw, r), Y[k] + r, Z[k]]);
          });
          if (o.folders !== false) for (const c of cset) {
            const lh = wl(15 * 1.4), lw = folderLabels[c].aspect * lh * 0.5, top = cY[c] + bs[members[c][0]] + wl(10);
            items.push([cX[c] - lw, top, cX[c] + lw, top + lh, cZ[c]]);
          }
          let x0 = 1e9, x1 = -1e9, y0 = 1e9, y1 = -1e9;
          for (const it of items) { x0 = Math.min(x0, it[0]); x1 = Math.max(x1, it[2]); y0 = Math.min(y0, it[1]); y1 = Math.max(y1, it[3]); }
          cx = (x0 + x1) / 2; cy = (y0 + y1) / 2;
          d = 20;
          for (const it of items) {
            const wn = Math.max(Math.abs(it[0] - cx), Math.abs(it[2] - cx)), hn = Math.max(Math.abs(it[1] - cy), Math.abs(it[3] - cy));
            d = Math.max(d, Math.max((wn * H) / (2 * tanH * hwPx), (hn * H) / (2 * tanH * huPx)) + (it[4] - zc));
          }
          d = Math.min(d * 1.02, 6000);
        }
        if (o.minR) d = Math.max(d, (o.minR * H) / (2 * tanH * Math.min(hwPx, huPx)));
        d = Math.max(d, H / (2 * tanH * (phone ? 3.2 : 3.8)));   // never closer than balls of about 20 px: a giant ball is not a better view
        const target = new V3().addScaledVector(b.right, cx - ((pd.left || 0) / 2) / ppuAt(d)).addScaledVector(b.up, cy + (padT - padB) / 2 / ppuAt(d)).addScaledVector(b.dir, zc);
        return { dist: d, target };
      }
      const visibleIds = () => { const r = []; for (let i = 0; i < N; i++) if (filterVis[cl[i]]) r.push(i); return r; };
      const computeFitDist = () => {
        const p = poseFor(order, HOME.yaw, HOME.pitch, { spread: 1 });
        fitDist = p.dist; DMAX = Math.max(1500, p.dist * 8);
        return p;
      };
      const fitView = (animate) => {
        const ids = visibleIds();
        const v = VIEWS[S.view] || VIEWS.front;
        const yaw = S.view ? v.yaw : cam.yaw, pitch = S.view ? v.pitch : cam.pitch;
        if (S.view) spreadT = v.spread;
        const p = poseFor(ids.length ? ids : order, yaw, pitch, { spread: S.view ? v.spread : spreadT });
        flyTo({ yaw, pitch, dist: p.dist, target: p.target }, animate ? {} : { instant: true });
      };

      // ---------- selection / focus ----------
      const select = (i, quiet) => {
        const p = i >= 0 ? nodes[i].p : null;
        if (selected === i) return;
        selected = i; S.selected = p;
        el.setAttribute('aria-label', i >= 0 ? 'Selected note: ' + nodeLabels[i].title + '. Enter opens it, Tab goes to the next note.' : 'Graph of your notes. Tab moves between notes, Enter opens the selected note, plus and minus zoom, arrows move.');
        retarget(); poke();
        if (!quiet) emit(true);
      };
      const focusIds = (ids, o = {}) => {
        if (!ids.length) return;
        touched = true; stopTour();
        const p = poseFor(ids, cam.yaw, cam.pitch, { minR: o.minR || 0 });
        flyTo({ dist: p.dist, target: p.target }, o.fly || {});
        poke();
      };
      const unhide = (i) => {
        if (filterVis[cl[i]]) return;
        if (S.filter) { const k = clArea[cl[i]]; if (!S.filter.includes(k)) setAreaFilter([...S.filter, k], true); }
      };
      const focusNodeIdx = (i) => {
        unhide(i);
        select(i, true);
        const ids = [i, ...[...adj[i]].filter((j) => filterVis[cl[j]])];
        focusIds(ids, { minR: 17 });
        emit(true);
      };
      // Zoom in as far as the names need: when a group is too big for its names to fit between the balls on this screen, come closer instead.
      const capDist = (ids, p) => {
        if (ids.length < 4) return p;
        const nn = ids.map((a) => { let b = 1e9; for (const j of ids) if (j !== a) b = Math.min(b, pos[a].distanceTo(pos[j])); return b; }).sort((x, y) => x - y);
        const med = nn[Math.floor(nn.length / 2)] || 20;
        const dmax = (med * H) / (2 * tanH * (phone ? 40 : 34));
        if (p.dist > dmax) p.dist = Math.max(dmax, 30);
        return p;
      };
      // Of eight directions to look from, the one that frames the group closest (the area's own direction wins unless another is clearly better).
      const bestYaw = (ids, pitch, preferred, opts) => {
        let best = preferred, bd = poseFor(ids, preferred, pitch, opts).dist;
        for (let k = 1; k < 8; k++) {
          const y = preferred + k * Math.PI / 4, d = poseFor(ids, y, pitch, opts).dist * 1.08;
          if (d < bd) { bd = d; best = y; }
        }
        return best;
      };
      const focusClusterIdx = (c) => {
        const ids = members[c].filter((i) => filterVis[cl[i]]); if (!ids.length) return false;
        const pitch = 1.1, yaw = bestYaw(ids, pitch, areaAngle[clArea[c]] || 0, { minR: 22 });
        const p = capDist(ids, poseFor(ids, yaw, pitch, { minR: 22 }));
        if (p.dist > cam.dist * 0.95) return false;   // would not zoom in
        stopTour(); touched = true; S.view = null; spot = ids;
        flyTo({ yaw, pitch, dist: p.dist, target: p.target }); poke(); emit(true);
        return true;
      };
      const clusterIds = (dir) => {   // the folder itself plus everything below it (an area key like '04_Projects' covers the whole area)
        const d = String(dir || '').replace(/\/+$/, '');
        let ids = [];
        clusters.forEach((c, ci) => { if (c === d || (d && c.startsWith(d + '/')) || (d && clArea[ci] === d && !d.includes('/'))) ids = ids.concat(members[ci]); });
        return ids;
      };

      // ---------- filter / search ----------
      function setAreaFilter(keys, silent) {
        const arr = Array.isArray(keys) && keys.length ? [...new Set(keys)] : null;
        S.filter = arr;
        filterVis = clusters.map((c, ci) => !arr || arr.includes(clArea[ci]));
        if (selected >= 0 && !filterVis[cl[selected]]) select(-1, true);
        if (hoverIdx >= 0 && !filterVis[cl[hoverIdx]]) hoverIdx = -1;
        retarget(); poke();
        if (!silent) { emit(true); if (!entering) { touched = true; stopTour(); fitView(true); } }
      }
      function setSearch(text) {
        const q = String(text || '').trim().toLowerCase();
        S.search = String(text || '');
        if (!q) { matches = null; matchCount = N; } else {
          const tok = q.split(/\s+/);
          matches = new Uint8Array(N); matchCount = 0;
          for (let i = 0; i < N; i++) {
            const h = (nodeLabels[i].title + ' ' + nodes[i].p).toLowerCase();
            if (tok.every((t) => h.includes(t))) { matches[i] = 1; matchCount++; }
          }
        }
        retarget(); poke(); emit(true);
      }

      // ---------- picking (uses the screen positions of the last frame) ----------
      let mx = 0, my = 0;
      const pickNode = (px, py, radius, ballsOnly, labelsOnly) => {
        const r = el.getBoundingClientRect(); const x = px - r.left, y = py - r.top;
        let best = -1, bestD = 1e18;
        for (let i = 0; i < N && !labelsOnly; i++) {
          if (op[i] < 0.3 || zvA[i] <= 0.05) continue;
          const dx = scrX[i] - x, dy = scrY[i] - y, d2 = dx * dx + dy * dy, tol = Math.max(radius, rPx[i] + 5);
          if (d2 > tol * tol) continue;
          const score = d2 - (rPx[i] * rPx[i]) * 0.5 + zvA[i] * 0.001;
          if (score < bestD) { bestD = score; best = i; }
        }
        if (best < 0 && !ballsOnly) for (let i = 0; i < N; i++) {   // a tap on a note's name counts as a tap on the note
          const lb = nodeLabels[i];
          if (!lb.sp || !lb.sp.visible || lb.a < 0.4 || zvA[i] <= 0.05) continue;
          if (Math.abs(x - scrX[i] - (lb.dx || 0)) <= (lb.hPx * lb.aspect) / 2 && Math.abs(y - scrY[i] - lb.off) <= lb.hPx / 2) return i;
        }
        return best;
      };
      const labelBox = [];   // folder name boxes of the last frame: [x0,y0,x1,y1]
      const pickFolder = (px, py) => {
        const r = el.getBoundingClientRect(); const x = px - r.left, y = py - r.top;
        for (let c = 0; c < C; c++) { const b = labelBox[c]; if (b && folderLabels[c].a > 0.2 && x >= b[0] && x <= b[2] && y >= b[1] && y <= b[3]) return c; }
        // The colored halo is a button too: a click anywhere inside it zooms into that folder (the smallest halo under the pointer wins),
        // unless the halo already fills the screen.
        const lim = Math.min(W, H) * 0.48;
        let best = -1, bd = 1e18, near = -1, nd = 1e18;
        for (let c = 0; c < C; c++) {
          const hb = haloBox[c]; if (!hb || cv[c] < 0.5 || hb[2] > lim) continue;
          const d = Math.hypot(hb[0] - x, hb[1] - y);
          if (d <= hb[2] && hb[2] < bd) { bd = hb[2]; best = c; }          // inside: the smallest halo wins
          else if (d <= Math.max(hb[2], 14) + 14 && d < nd) { nd = d; near = c; }   // just outside (a thumb or a bit of jitter): the nearest one
        }
        return best >= 0 ? best : near;
      };
      const haloBox = [];   // [sx, sy, radiusPx]

      // ---------- tour ----------
      let tour = null, spot = null;   // spot = notes whose names must all be shown (tour stop or area jump)
      function startTour() {
        if (tour) return;
        const RANKED = [...clOrder].sort((a, b) => (clusters[a] < clusters[b] ? -1 : 1));
        const steps = [{ all: true }, ...RANKED.map((ci) => ({ ci }))];
        tour = { steps, k: -1, phase: 'idle', t0: 0, baseYaw: 0, basePitch: 0 };
        S.autoTour = true; touched = true; cancelMotion(); tourNext(); poke(); emit(true);
      }
      function stopTour() {
        if (!tour) return;
        tour = null; spot = null; S.autoTour = false; emit(true);
      }
      // A folder whose names do not fit on this screen at a readable size is visited in slices (pie wedges), so every name gets its turn.
      function tourParts(ci) {
        const ids = members[ci].filter((i) => filterVis[cl[i]]);
        const whole = poseFor(ids, 0, 1.15, { minR: 14 });
        const q = Math.min(4, Math.ceil(whole.dist / Math.max(1, capDist(ids, { dist: 1e9 }).dist) - 0.15));
        if (ids.length < 6 || q < 2) return [ids];
        const c0 = cen[ci];
        const sorted = ids.slice().sort((x, y) => Math.atan2(pos[x].z - c0.z, pos[x].x - c0.x) - Math.atan2(pos[y].z - c0.z, pos[y].x - c0.x));
        const parts = [], per = Math.ceil(sorted.length / q);
        for (let s = 0; s < sorted.length; s += per) parts.push(sorted.slice(s, s + per));
        return parts;
      }
      function tourNext() {
        if (!tour) return;
        let st = tour.steps[tour.k];
        if (!(st && st.parts && st.sub < st.parts.length)) {
          tour.k = (tour.k + 1) % tour.steps.length;
          st = tour.steps[tour.k];
          if (!st.all) { st.parts = tourParts(st.ci); st.sub = 0; }
        }
        const dir = tour.k % 2 ? 1 : -1;
        let yaw = 0.22 * dir, pitch = 1.15, ids, p;
        if (st.all) { ids = visibleIds(); yaw = HOME.yaw; pitch = HOME.pitch; p = poseFor(ids.length ? ids : order, yaw, pitch, { minR: 14 }); }
        else {
          ids = st.parts[st.sub++]; yaw = bestYaw(ids.length ? ids : order, pitch, areaAngle[clArea[st.ci]], { minR: 14 }) + 0.15 * dir;
          p = poseFor(ids.length ? ids : order, yaw, pitch, { minR: 14 });
          if (st.parts.length > 1) p = capDist(ids, p);
        }
        tour.phase = 'fly';
        spot = st.all ? null : ids;
        flyTo({ yaw, pitch, dist: p.dist, target: p.target }, { dur: 1700, done: () => { if (tour) { tour.phase = 'dwell'; tour.t0 = performance.now(); tour.baseYaw = cam.yaw; tour.basePitch = cam.pitch; } } });
        if (reduce) { tour.phase = 'dwell'; tour.t0 = performance.now(); tour.baseYaw = cam.yaw; tour.basePitch = cam.pitch; }
        S.view = null;
      }
      const stepTour = (now) => {
        if (!tour) return false;
        if (tour.phase === 'dwell') {
          const u = (now - tour.t0) / 1000;
          if (!reduce) { cam.yaw = tour.baseYaw + 0.2 * Math.sin(u * 0.55); cam.pitch = clamp(tour.basePitch + 0.04 * Math.sin(u * 0.4), PMIN, PMAX); }
          if (u > 5) tourNext();
        }
        return true;
      };

      // ---------- labels ----------
      // In the overview only one name per area is shown; subfolder and note names appear once you zoom in.
      const isHead = clusters.map((c, ci) => ci === (clusters.indexOf(clArea[ci]) >= 0 ? clusters.indexOf(clArea[ci]) : clOrder.find((o) => clArea[o] === clArea[ci])));
      const far = () => labelMode === 'auto' && !matches && cam.dist > fitDist * 0.7;
      let labelMode = S.labelMode;
      const placed = [];
      const collides = (x0, y0, x1, y1) => { for (let k = 0; k < placed.length; k++) { const q = placed[k]; if (x0 < q[2] && x1 > q[0] && y0 < q[3] && y1 > q[1]) return true; } return false; };
      const cand = [];
      function labelsPass(now, dt) {
        let more = false;
        const f = focusNow(), nb = f >= 0 ? adj[f] : null;
        const k = 1 - Math.exp(-dt / 0.09);
        const pd = padsOf(W);
        placed.length = 0;
        for (let i = 0; i < N; i++) nodeLabels[i].ta = 0;
        for (let c = 0; c < C; c++) folderLabels[c].ta = 0;
        // 1) the notes you point at come first: hovered/dragged, selected, then the neighbours of the focus.
        const forced = [];
        if (f >= 0) forced.push(f);
        if (selected >= 0 && selected !== f) forced.push(selected);
        if (nb) { let n = 0; for (const j of nb) { if (op[j] > 0.3 && n++ < 24) forced.push(j); } }
        if (curIdx !== undefined && op[curIdx] > 0.3 && !forced.includes(curIdx)) forced.push(curIdx);
        const fsFor = (i) => clamp(ppuAt(zvA[i]) * 3.6, labelMode === 'all' ? 10 : 11, 15.5) * (phone ? 1.08 : 1);
        const placeNote = (i, check, balls) => {
          const lb = nodeLabels[i];
          if (zvA[i] <= 0.05) return false;
          const fs = fsFor(i) + (i === f ? 1 : 0), hPx = fs * 1.4 * lb.nl, wPx = hPx * lb.aspect;
          const off = rPx[i] + hPx * 0.5 - 1;
          const cx = scrX[i], cy = scrY[i] + off;
          if (cx + wPx / 2 < -4 || cx - wPx / 2 > W + 4 || cy + hPx / 2 < -4 || cy - hPx / 2 > H + 4) return false;
          const b = [cx - wPx * 0.46, cy - hPx * 0.41, cx + wPx * 0.46, cy + hPx * 0.41];
          if (check && collides(b[0], b[1], b[2], b[3])) return false;
          if (balls && !lowRes) for (let j = 0; j < N; j++) { if (j === i || op[j] < 0.3 || rPx[j] < 2.5) continue; const rr = rPx[j] * 0.92; if (scrX[j] + rr > b[0] && scrX[j] - rr < b[2] && scrY[j] + rr > b[1] && scrY[j] - rr < b[3]) return false; }
          placed.push(b);
          lb.ta = Math.min(1, op[i] * (check ? 1 : 1));
          lb.fs = fs; lb.hPx = hPx; lb.off = off; lb.dx = 0; lb.lead = null;
          return true;
        };
        forced.forEach((i, k) => placeNote(i, k > 1 && i !== curIdx, false));
        // 2) folder names: stay visible at every distance, fade a little when a folder fills the screen.
        const showF = labelMode === 'auto' || labelMode === 'all' || labelMode === 'folders';
        const showN = labelMode === 'auto' || labelMode === 'all';
        for (let c = 0; c < C; c++) { labelBox[c] = null; folderLabels[c].offscreen = true; }
        if (showF) {
          for (const c of clOrder) {
            const lb = folderLabels[c];
            if (cv[c] < 0.05 || (far() && !isHead[c])) continue;
            const ce = cen[c];
            const dx = ce.x - camPos.x, dy = ce.y - camPos.y, dz = ce.z - camPos.z;
            const zv = dx * fwdV.x + dy * fwdV.y + dz * fwdV.z; if (zv <= 0.05) continue;
            const ppu = ppuAt(zv), sx = W / 2 + (dx * rightV.x + dy * rightV.y + dz * rightV.z) / (zv * tanH * camera.aspect) * W / 2, sy = H / 2 - (dx * upV.x + dy * upV.y + dz * upV.z) / (zv * tanH) * H / 2;
            const rp = haloR[c] * ppu;
            const fs = clamp(rp * 0.22, 14, 24) * (phone ? 0.95 : 1), hPx = fs * 1.4, wPx = hPx * lb.aspect;
            if (sx + rp + wPx < 0 || sx - rp - wPx > W || sy + rp + hPx < 0 || sy - rp - hPx > H) continue;
            lb.offscreen = false;
            let cx = sx, cy = sy - rp - hPx * 0.4;
            if (rp > 70) { cx = clamp(cx, wPx / 2 + 6, W - wPx / 2 - 6); cy = clamp(cy, Math.max(hPx / 2 + 6, pd.top - 12 + hPx / 2), H - pd.bottom - hPx / 2); }
            lb.fs = fs; lb.hPx = hPx; lb.sx = cx; lb.sy = cy;
            let ok = false;
            for (let t = 0; t < 5; t++) {
              const yy = cy - t * hPx * 0.9;
              const b = [cx - wPx * 0.47, yy - fs * 0.62, cx + wPx * 0.47, yy + fs * 0.62];
              if (!collides(b[0], b[1], b[2], b[3]) || (t === 4 && members[c].length >= 3)) { placed.push(b); cy = yy; ok = true; break; }
            }
            if (!ok) continue;
            lb.sy = cy;
            lb.ta = 1 - 0.55 * smooth(0.4 * Math.min(W, H), 1.2 * Math.min(W, H), rp);
            lb.fs = fs; lb.hPx = hPx; lb.sx = cx; lb.sy = cy;
            labelBox[c] = [cx - wPx / 2, cy - hPx / 2, cx + wPx / 2, cy + hPx / 2];
          }
        }
        // Spot (area jump, tour): every name of the group is shown. A name sits right under its ball; when a neighbour is in the way it takes the
        // nearest free place around the ball (above, beside, a bit further) and a thin line ties it to its ball.
        if (spot && !far()) {
          const padTop = pd.top, padBot = H - pd.bottom + 40;
          const order2 = [...spot].filter((i) => !(nodeLabels[i].ta > 0) && op[i] > 0.3 && zvA[i] > 0.05).sort((x, y) => bs[y] - bs[x] || scrY[x] - scrY[y]);
          for (const i of order2) {
            const lb = nodeLabels[i];
            const fs = clamp(fsFor(i), 11, 14), hPx = fs * 1.4 * lb.nl, wPx = hPx * lb.aspect, r = rPx[i];
            const hw = wPx * 0.46, hh = hPx * 0.41, cx0 = scrX[i], cy0 = scrY[i];
            let chosen = null;
            for (let s = 0; s < 4 && !chosen; s++) {
              const ex = s * hh * 1.7, dyb = r + hh + 1 + ex, dxr = r + hw + 3 + ex * 1.2, dxs = hw * 0.8 + r * 0.3 + ex * 0.6;
              const slots = [[0, dyb], [0, -dyb], [dxs, dyb], [-dxs, dyb], [dxs, -dyb], [-dxs, -dyb], [dxr, 0], [-dxr, 0]];
              for (const [dx, dy] of slots) {
                const b = [cx0 + dx - hw, cy0 + dy - hh, cx0 + dx + hw, cy0 + dy + hh];
                if (b[0] < 3 || b[2] > W - 3 || b[1] < padTop || b[3] > padBot) continue;
                if (collides(b[0], b[1], b[2], b[3])) continue;
                let hit = false;
                for (let j = 0; j < N; j++) { if (j === i || op[j] < 0.3 || rPx[j] < 2.5) continue; const rr = rPx[j] * 0.92; if (scrX[j] + rr > b[0] && scrX[j] - rr < b[2] && scrY[j] + rr > b[1] && scrY[j] - rr < b[3]) { hit = true; break; } }
                if (hit) continue;
                chosen = { dx, dy, b }; break;
              }
            }
            if (!chosen) continue;   // no free place at all: this name stays hidden rather than overlapping another
            const { dx, dy, b } = chosen;
            placed.push(b); lb.ta = 1; lb.fs = fs; lb.hPx = hPx; lb.off = dy; lb.dx = dx;
            const nx = clamp(0, b[0] - cx0, b[2] - cx0), ny = clamp(0, b[1] - cy0, b[3] - cy0);
            lb.lead = Math.hypot(nx, ny) > r + 5 ? [nx, ny] : null;
          }
        }
        // 3) note names: most linked first, then by closeness to the middle of the screen; collision culling in screen space.
        if (showN && !far()) {
          cand.length = 0;
          for (let i = 0; i < N; i++) {
            if (nodeLabels[i].ta > 0 || op[i] < 0.3 || zvA[i] <= 0.05) continue;
            if (rPx[i] < 1.3 && labelMode !== 'all') continue;
            const dxc = scrX[i] - W / 2, dyc = scrY[i] - H / 2;
            if (scrX[i] < -20 || scrX[i] > W + 20 || scrY[i] < -20 || scrY[i] > H + 20) continue;
            const pri = bs[i] * 100 + (matches && matches[i] ? 4e4 : 0) - (dxc * dxc + dyc * dyc) * 0.0008;
            cand.push([pri, i]);
          }
          cand.sort((a, b) => b[0] - a[0]);
          const cap = labelMode === 'all' ? 420 : phone ? 70 : 130;
          let n = 0;
          for (const [, i] of cand) { if (n >= cap) break; if (placeNote(i, labelMode !== 'all', labelMode !== 'all')) n++; }
        }
        // 4) animate the alpha and place the sprites.
        const entGate = (i) => (entering ? clamp((now - t0 - entDelay[i] - 250) / 250, 0, 1) : 1);
        for (let i = 0; i < N; i++) {
          const lb = nodeLabels[i];
          const ta = lb.ta * entGate(i);
          if (Math.abs(ta - lb.a) > 0.01) { lb.a += (ta - lb.a) * k; more = true; } else lb.a = ta;
          if (lb.a < 0.02) { if (lb.sp) lb.sp.visible = false; continue; }
          if (lb.ta === 0 && !lb.sp) continue;
          if (!lb.sp) buildSprite(lb, cl[i]);
          lb.used = now;
          const ppu = ppuAt(zvA[i]);
          lb.sp.visible = true; lb.sp.material.opacity = lb.a;
          lb.sp.scale.set((lb.hPx * lb.aspect) / ppu, lb.hPx / ppu, 1);
          lb.sp.position.copy(pos[i]).addScaledVector(upV, -lb.off / ppu).addScaledVector(rightV, (lb.dx || 0) / ppu);
        }
        // Thin lines from a name that had to move to its ball.
        {
          let n = 0;
          for (let i = 0; i < N; i++) {
            const lb = nodeLabels[i];
            if (!lb.lead || !lb.sp || !lb.sp.visible || lb.a < 0.05 || zvA[i] <= 0.05) continue;
            const ppu = ppuAt(zvA[i]), a = pos[i], v = lb.a * 0.55;
            leadPos[n * 6] = a.x; leadPos[n * 6 + 1] = a.y; leadPos[n * 6 + 2] = a.z;
            leadPos[n * 6 + 3] = a.x + rightV.x * lb.lead[0] / ppu - upV.x * lb.lead[1] / ppu;
            leadPos[n * 6 + 4] = a.y + rightV.y * lb.lead[0] / ppu - upV.y * lb.lead[1] / ppu;
            leadPos[n * 6 + 5] = a.z + rightV.z * lb.lead[0] / ppu - upV.z * lb.lead[1] / ppu;
            const cr = lerp(col.bg.r, col.text.r, v), cg = lerp(col.bg.g, col.text.g, v), cb = lerp(col.bg.b, col.text.b, v);
            leadCol[n * 6] = leadCol[n * 6 + 3] = cr; leadCol[n * 6 + 1] = leadCol[n * 6 + 4] = cg; leadCol[n * 6 + 2] = leadCol[n * 6 + 5] = cb;
            n++;
          }
          leadGeo.setDrawRange(0, n * 2); leadGeo.attributes.position.needsUpdate = true; leadGeo.attributes.color.needsUpdate = true; leadLines.visible = n > 0;
        }
        for (let c = 0; c < C; c++) {
          const lb = folderLabels[c];
          if (lb.offscreen) lb.a = 0;
          const ta = lb.ta * cv[c];
          if (Math.abs(ta - lb.a) > 0.01) { lb.a += (ta - lb.a) * k; more = true; } else lb.a = ta;
          if (lb.a < 0.02) { if (lb.sp) lb.sp.visible = false; continue; }
          if (!lb.sp) buildSprite(lb, c);
          lb.used = now;
          const ce = cen[c];
          const zv = (ce.x - camPos.x) * fwdV.x + (ce.y - camPos.y) * fwdV.y + (ce.z - camPos.z) * fwdV.z, ppu = ppuAt(zv);
          // Position from the screen box we claimed: back-project the centre.
          const b = labelBox[c] || [lb.sx - 1, lb.sy - 1, lb.sx + 1, lb.sy + 1];
          const sx = (b[0] + b[2]) / 2, sy = (b[1] + b[3]) / 2;
          const wx = ((sx - W / 2) / (W / 2)) * zv * tanH * camera.aspect, wy = -((sy - H / 2) / (H / 2)) * zv * tanH;
          lb.sp.visible = true; lb.sp.material.opacity = lb.a;
          lb.sp.scale.set((lb.hPx * lb.aspect) / ppu, lb.hPx / ppu, 1);
          lb.sp.position.copy(camPos).addScaledVector(fwdV, zv).addScaledVector(rightV, wx).addScaledVector(upV, wy);
        }
        // Free textures of names that have not been shown for a while.
        if (liveTex > 260) {
          for (let i = 0; i < N; i++) { const lb = nodeLabels[i]; if (lb.sp && lb.a < 0.02 && now - lb.used > 4000) dropSprite(lb); }
        }
        return more;
      }

      // ---------- the render loop ----------
      let frameEma = 0.016, slowFrames = 0, lastRender = 0, lowRes = false, settle = 0;
      // Draw at 1x while the camera moves, sharpen again once it rests.
      const setLowRes = (on) => { if (on === lowRes) return; lowRes = on; renderer.setPixelRatio(on ? Math.min(1, pr) : pr); resize(); renderDirty = true; };
      const _v = new V3();
      function loop(ts) {
        state.raf = 0;
        if (state.destroyed) return;
        const rawDt = lastTs ? (ts - lastTs) / 1000 : 0.016;
        const dt = Math.min(0.05, rawDt);
        lastTs = ts;
        const now = performance.now();
        let more = false;     // something is still moving (needs more frames)
        if (stepCamera(now, dt)) more = true;
        if (stepTour(now)) more = true;
        // Layers moving apart (top / side / iso views).
        if (Math.abs(spread - spreadT) > 0.002) {
          const ns = reduce ? spreadT : spread + (spreadT - spread) * (1 - Math.exp(-dt / 0.2));
          const ds = ns - spread; spread = Math.abs(spreadT - ns) < 0.002 ? spreadT : ns;
          for (let i = 0; i < N; i++) { pos[i].z += lz[i] * ds; home[i].z += lz[i] * ds; }
          computeCenters(); linkPosDirty = true; more = true;
        }
        // Notes: springing back home, fades (filter / search / focus), hover scale, glow.
        const kf = 1 - Math.exp(-dt / 0.13), kh = 1 - Math.exp(-dt / 0.09), kHome = 1 - Math.exp(-dt / 0.11);
        let opChanged = false;
        for (let i = 0; i < N; i++) {
          if (homing[i]) {
            _v.subVectors(home[i], pos[i]);
            if (_v.length() < 0.04) { pos[i].copy(home[i]); homing[i] = false; } else pos[i].addScaledVector(_v, kHome);
            linkPosDirty = true; more = true;
          }
          if (Math.abs(opT[i] - op[i]) > 0.004) { op[i] += (opT[i] - op[i]) * kf; opChanged = true; more = true; } else if (op[i] !== opT[i]) { op[i] = opT[i]; opChanged = true; }
          if (Math.abs(hvT[i] - hv[i]) > 0.004) { hv[i] += (hvT[i] - hv[i]) * kh; more = true; } else hv[i] = hvT[i];
          if (Math.abs(glT[i] - gl[i]) > 0.004) { gl[i] += (glT[i] - gl[i]) * kh; more = true; } else gl[i] = glT[i];
        }
        for (let c = 0; c < C; c++) { if (Math.abs(cvT[c] - cv[c]) > 0.004) { cv[c] += (cvT[c] - cv[c]) * kf; more = true; } else cv[c] = cvT[c]; }
        if (opChanged) linkColDirty = true;
        if (entering) { if (now - t0 > 760) entering = false; else more = true; }
        if (dragIdx >= 0) linkPosDirty = true;

        if (!renderDirty && !more) {
          // Only the soft pulse of the ring may keep us running (at a calm 30 fps), and only for a few seconds after you touched something.
          if (curRing && !reduce && !document.hidden && now < pulseUntil) { if (now - lastRender < 30) { state.raf = requestAnimationFrame(loop); return; } } else { lastTs = 0; return; }
        }
        const moving = !!(fly || goal || vel.yaw || vel.pitch || vel.px || vel.py || dragIdx >= 0 || pinch || (drag && drag.moved > 8));
        clearTimeout(settle);
        if (moving) { setLowRes(true); settle = setTimeout(() => { if (!state.destroyed) { setLowRes(false); kick(); } }, 180); }
        else setLowRes(false);
        place();
        const entScale = (i) => (entering ? easeBack(clamp((now - t0 - entDelay[i]) / 300, 0, 1)) : 1);
        // Project every note.
        for (let i = 0; i < N; i++) {
          const p = pos[i];
          const dx = p.x - camPos.x, dy = p.y - camPos.y, dz = p.z - camPos.z;
          const zv = dx * fwdV.x + dy * fwdV.y + dz * fwdV.z;
          zvA[i] = zv;
          if (zv > 0.05) {
            const ppu = ppuAt(zv);
            scrX[i] = W / 2 + (dx * rightV.x + dy * rightV.y + dz * rightV.z) * ppu;
            scrY[i] = H / 2 - (dx * upV.x + dy * upV.y + dz * upV.z) * ppu;
          } else { scrX[i] = scrY[i] = -9999; }
        }
        order.sort((a, b) => zvA[b] - zvA[a]);   // far first
        const fogMin = 0.5;
        for (let k = 0; k < N; k++) {
          const i = order[k], p = pos[i];
          const ppu = ppuAt(Math.max(0.05, zvA[i]));
          const e = entScale(i);
          let r = bs[i] * (1 + 0.38 * hv[i]) * Math.max(0, e);
          r = Math.max(r, (2.4 / ppu) * clamp(e, 0, 1));
          rPx[i] = r * ppu;
          aPos[k * 3] = p.x; aPos[k * 3 + 1] = p.y; aPos[k * 3 + 2] = p.z;
          const c = colorOfCluster[cl[i]];
          aCol[k * 3] = c.r; aCol[k * 3 + 1] = c.g; aCol[k * 3 + 2] = c.b;
          aSize[k] = r; aAlpha[k] = op[i] * clamp(e * 2, 0, 1); aGlow[k] = gl[i];
        }
        for (const key in attrs) attrs[key].needsUpdate = true;
        // Depth cue.
        const fogNear = cam.dist - vaultR * 0.2, fogFar = cam.dist + vaultR * 1.6;
        ballMat.uniforms.uFogNear.value = fogNear; ballMat.uniforms.uFogFar.value = fogFar; ballMat.uniforms.uFogMin.value = fogMin;
        scene.fog.near = fogNear; scene.fog.far = fogFar; scene.fog.color.copy(col.bg);
        // Links.
        const showLinks = S.linksVisible && L > 0;
        const f = focusNow();
        const fT = f >= 0 && S.linksVisible ? 1 : 0;
        if (Math.abs(fT - fAmt) > 0.004) { fAmt += (fT - fAmt) * (1 - Math.exp(-dt / 0.1)); more = true; } else fAmt = fT;
        const lineTarget = showLinks ? (f >= 0 ? 0.07 : 0.3) : 0;
        let lo = lineMat.opacity;
        if (Math.abs(lineTarget - lo) > 0.004) { lo += (lineTarget - lo) * (1 - Math.exp(-dt / 0.12)); lineMat.opacity = lo; more = true; } else lineMat.opacity = lineTarget;
        lines.visible = lineMat.opacity > 0.01;
        if (linkPosDirty) {
          for (let l = 0; l < L; l++) { const a = pos[links[l][0]], b = pos[links[l][1]]; lenF[l] = clamp(1.3 - a.distanceTo(b) / (vaultR * 1.1), 0.16, 1); linePos[l * 6] = a.x; linePos[l * 6 + 1] = a.y; linePos[l * 6 + 2] = a.z; const far = clArea[cl[links[l][0]]] !== clArea[cl[links[l][1]]], e = far ? a : b; linePos[l * 6 + 3] = e.x; linePos[l * 6 + 4] = e.y; linePos[l * 6 + 5] = e.z; }
          lineGeo.attributes.position.needsUpdate = true; linkPosDirty = false;
        }
        if (linkColDirty) {
          const bg = col.bg;
          for (let l = 0; l < L; l++) {
            const [a, b] = links[l], v = Math.min(op[a], op[b]) * lenF[l], t = linkTint[l];
            const cr = lerp(bg.r, lerp(t.r, col.muted.r, 0.4), v), cg = lerp(bg.g, lerp(t.g, col.muted.g, 0.4), v), cb = lerp(bg.b, lerp(t.b, col.muted.b, 0.4), v);
            lineCol[l * 6] = lineCol[l * 6 + 3] = cr; lineCol[l * 6 + 1] = lineCol[l * 6 + 4] = cg; lineCol[l * 6 + 2] = lineCol[l * 6 + 5] = cb;
          }
          lineGeo.attributes.color.needsUpdate = true; linkColDirty = false;
        }
        if (hlIdx >= 0 && (fAmt > 0.004 || fT)) {
          let n = 0; const a = pos[hlIdx];
          for (const j of adj[hlIdx]) { if (op[j] < 0.2) continue; const b = pos[j]; hiPos.set([a.x, a.y, a.z, b.x, b.y, b.z], n * 6); n++; }
          hiGeo.attributes.position.needsUpdate = true; hiGeo.setDrawRange(0, n * 2);
          hiMat.opacity = 0.85 * fAmt; hiMat.color.copy(col.text); hiLines.visible = n > 0;
        } else hiLines.visible = false;
        // Folder halos: strong when far away (islands of color), faint when you are inside a folder.
        for (let c = 0; c < C; c++) {
          const sp = halos[c], ce = cen[c];
          const dx = ce.x - camPos.x, dy = ce.y - camPos.y, dz = ce.z - camPos.z;
          const zv = dx * fwdV.x + dy * fwdV.y + dz * fwdV.z;
          if (zv <= 0.05) { sp.visible = false; haloBox[c] = null; continue; }
          const ppu = ppuAt(zv), rp = haloR[c] * ppu;
          haloBox[c] = [W / 2 + (dx * rightV.x + dy * rightV.y + dz * rightV.z) * ppu, H / 2 - (dx * upV.x + dy * upV.y + dz * upV.z) * ppu, rp];
          const ef = entering ? clamp((now - t0 - 60) / 500, 0, 1) : 1;
          let a = lerp(0.3, 0.07, smooth(70, 520, rp)) * (col.light ? 0.85 : 1) * cv[c] * ef;
          if (f >= 0 && cl[f] === c) a += 0.05;
          haloMats[c].opacity = a; sp.visible = a > 0.01;
          sp.position.copy(ce); sp.scale.setScalar(haloR[c] * 2.3);
        }
        // Rings: the current note (pulsing) and the selected / keyboard-focused note.
        const ringAt = (ring, i, gap, a, pulse) => {
          if (i < 0 || op[i] < 0.2 || zvA[i] <= 0.05) { ring.visible = false; return; }
          const ppu = ppuAt(zvA[i]);
          const rpx = rPx[i] + gap + pulse * 4;
          ring.visible = true; ring.position.copy(pos[i]); ring.scale.setScalar((rpx * 2.15) / ppu);
          ring.material.opacity = a * op[i];
        };
        const pulse = reduce ? 0 : 0.5 + 0.5 * Math.sin(now / 420);
        if (curRing) { curRing.material.color.copy(col.accent); ringAt(curRing, curIdx, 5, 0.55 + 0.4 * (1 - pulse), pulse); }
        selRing.material.color.copy(col.text);
        ringAt(selRing, selected, 4, 0.9, 0);
        if (labelsPass(now, dt)) more = true;
        if (fly || goal || vel.yaw || vel.px) more = true;
        emit(false, more);
        renderer.render(scene, camera);
        lastRender = now; renderDirty = more;   // keep rendering while names, links or highlights are still fading, not only while the camera moves
        // Slow frames (software GL, weak phones): lower the pixel ratio a step.
        if (more && rawDt > 0.001 && rawDt < 0.5) {
          frameEma = frameEma * 0.9 + rawDt * 0.1;
          if (frameEma > 0.036) { if (++slowFrames > 25 && pr > 1) { pr = Math.max(1, pr - 0.25); renderer.setPixelRatio(lowRes ? Math.min(1, pr) : pr); resize(); slowFrames = 0; frameEma = 0.016; } } else slowFrames = 0;
        }
        if (more || (curRing && !reduce && now < pulseUntil)) state.raf = requestAnimationFrame(loop); else lastTs = 0;
      }

      // ---------- pointer input ----------
      const ray = new THREE.Raycaster(), mouse = new THREE.Vector2(), plane = new THREE.Plane(), hit = new V3();
      let drag = null, pinch = null, lastTap = null, holdTimer = 0;
      const pts = new Map();
      const setHover = (i, over) => {
        if (i !== hoverIdx) { hoverIdx = i; retarget(); poke(); }
        el.style.cursor = i >= 0 || over ? 'pointer' : drag && drag.kind === 'orbit' ? 'grabbing' : 'grab';
      };
      const grabNode = (i) => {
        pinned[i] = true; homing[i] = false; dragIdx = i;
        plane.setFromNormalAndCoplanarPoint(camera.getWorldDirection(new V3()).negate(), pos[i]);
        retarget();
      };
      const dropNode = () => { if (dragIdx >= 0) { pinned[dragIdx] = false; homing[dragIdx] = true; dragIdx = -1; retarget(); kick(); } };
      const midOf = () => { const [a, b] = [...pts.values()]; return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, d: Math.max(10, Math.hypot(a.x - b.x, a.y - b.y)) }; };
      const userInput = () => { stopTour(); cancelMotion(); touched = true; poke(); };
      const pointFrom = (e) => { mx = e.clientX; my = e.clientY; };

      el.addEventListener('pointerdown', (e) => {
        if (e.pointerType === 'mouse' && e.button > 2) return;
        pointFrom(e);
        pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
        try { el.setPointerCapture(e.pointerId); } catch { /* ignore */ }
        el.focus({ preventScroll: true });
        userInput(); clearTimeout(holdTimer);
        if (pts.size === 2) { dropNode(); drag = null; lastTap = null; const m = midOf(); pinch = { d: m.d, x: m.x, y: m.y, t: performance.now(), vx: 0, vy: 0 }; return; }
        if (pts.size > 2) return;
        const touch = e.pointerType !== 'mouse';
        if (!touch && (e.button === 2 || e.button === 1 || e.shiftKey)) { drag = { kind: 'pan', x: e.clientX, y: e.clientY, moved: 0, t: performance.now() }; el.style.cursor = 'move'; return; }
        let i = aimAt(e.clientX, e.clientY, touch);
        if (i >= 0 && pickNode(e.clientX, e.clientY, 10) < 0 && labelHit(e.clientX, e.clientY)) i = -1;   // a folder name wins over a note that is only near
        drag = { kind: i >= 0 ? (touch ? 'pending' : 'node') : 'orbit', node: i, touch, x: e.clientX, y: e.clientY, sx: e.clientX, sy: e.clientY, moved: 0, t: performance.now() };
        if (i >= 0 && !touch) grabNode(i);
        if (i >= 0 && touch) {
          holdTimer = setTimeout(() => {
            if (drag && drag.kind === 'pending' && drag.moved < 12 && pts.size === 1) {
              drag.kind = 'node'; drag.held = true; grabNode(drag.node);
              if (navigator.vibrate) try { navigator.vibrate(12); } catch { /* not supported */ }
            }
          }, 380);
        }
      });
      // What a pointer aims at. A ball too small to aim at (under 6 px, 9 for a finger) does not count: the click then zooms into the folder under it.
      const aimAt = (px, py, touch) => {
        const b = pickNode(px, py, touch ? 28 : 12, true);
        if (b >= 0) return rPx[b] < (touch ? 9 : 6) && !(nodeLabels[b].a > 0.5) && pickFolder(px, py) >= 0 ? -1 : b;
        return pickNode(px, py, 0, false, true);   // a note's name
      };
      const labelHit = (px, py) => { const r = el.getBoundingClientRect(); const x = px - r.left, y = py - r.top; return labelBox.some((b, c) => b && folderLabels[c].a > 0.2 && x >= b[0] && x <= b[2] && y >= b[1] && y <= b[3]); };
      el.addEventListener('pointermove', (e) => {
        pointFrom(e);
        if (pts.has(e.pointerId)) pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
        if (pinch && pts.size >= 2) {
          const m = midOf(), now = performance.now(), [nx, ny] = ndc(m.x, m.y);
          const dtm = Math.max(1, now - pinch.t);
          panPx(m.x - pinch.x, m.y - pinch.y);
          zoomNow(cam.dist * (pinch.d / m.d), nx, ny);
          pinch.vx = lerp(pinch.vx, ((m.x - pinch.x) / dtm) * 1000, 0.4); pinch.vy = lerp(pinch.vy, ((m.y - pinch.y) / dtm) * 1000, 0.4);
          pinch.d = m.d; pinch.x = m.x; pinch.y = m.y; pinch.t = now;
          place(); kick(); return;
        }
        if (!drag) { if (e.pointerType === 'mouse') { const i = aimAt(e.clientX, e.clientY, false); setHover(i, i < 0 && pickFolder(e.clientX, e.clientY) >= 0); } return; }
        const dx = e.clientX - drag.x, dy = e.clientY - drag.y, now = performance.now(), dtm = Math.max(1, now - drag.t);
        drag.moved = Math.max(drag.moved, Math.hypot(e.clientX - drag.sx, e.clientY - drag.sy));
        drag.x = e.clientX; drag.y = e.clientY; drag.t = now;
        if (drag.kind === 'pending' && drag.moved > 12) { clearTimeout(holdTimer); drag.kind = 'orbit'; drag.node = -1; drag.slid = true; }
        if (drag.kind === 'node' && drag.moved > 5) {
          const r = el.getBoundingClientRect();
          mouse.x = ((e.clientX - r.left) / r.width) * 2 - 1; mouse.y = -((e.clientY - r.top) / r.height) * 2 + 1;
          ray.setFromCamera(mouse, camera);
          if (ray.ray.intersectPlane(plane, hit)) pos[drag.node].copy(hit);
          kick();
        } else if (drag.kind === 'pan') {
          panPx(dx, dy); drag.vx = lerp(drag.vx || 0, (dx / dtm) * 1000, 0.4); drag.vy = lerp(drag.vy || 0, (dy / dtm) * 1000, 0.4); place(); kick();
        } else if (drag.kind === 'orbit' && (drag.moved > 3 || drag.slid)) {
          const sens = drag.touch ? 0.005 : 0.0055;
          cam.yaw -= dx * sens; cam.pitch = clamp(cam.pitch + dy * sens * 0.45, PMIN, PMAX);
          vel.yaw = lerp(vel.yaw, (-dx * sens / dtm) * 1000, 0.45); vel.pitch = lerp(vel.pitch, (dy * sens / dtm) * 1000, 0.45);
          clearView(); el.style.cursor = 'grabbing'; place(); kick();
        }
      });
      const endPointer = (e) => {
        const had = pts.delete(e.pointerId);
        clearTimeout(holdTimer);
        if (pinch) {
          if (pts.size < 2) {
            const fresh = performance.now() - pinch.t < 90;
            if (fresh) { vel.px = clamp(pinch.vx, -2500, 2500); vel.py = clamp(pinch.vy, -2500, 2500); }
            pinch = null; drag = null; kick();
          }
          return;
        }
        if (!had) return;
        const d = drag; drag = null;
        if (!d) return;
        const tap = e.type === 'pointerup' && d.moved < (d.touch ? 14 : 8);
        const fresh = performance.now() - d.t < 70;
        if (d.kind === 'node') {
          const i = d.node;
          // A tap opens the note; a real drag (or a long press) sends the note back to its place.
          if (tap) { dragIdx = -1; pinned[i] = false; homing[i] = false; select(i); retarget(); if (onOpen) onOpen(nodes[i].p); } else dropNode();
        } else if (d.kind === 'pending' && tap) {
          select(d.node); if (onOpen) onOpen(nodes[d.node].p);
        } else if (d.kind === 'orbit') {
          if (tap) {
            vel.yaw = vel.pitch = 0;
            pointFrom(e);
            const fc = pickFolder(e.clientX, e.clientY), now = performance.now(), [nx, ny] = ndc(e.clientX, e.clientY);
            if (fc >= 0 && focusClusterIdx(fc)) { lastTap = null; }
            else if (lastTap && now - lastTap.t < 330 && Math.hypot(e.clientX - lastTap.x, e.clientY - lastTap.y) < 32) { lastTap = null; if (cam.dist < DMIN * 4) fitView(true); else zoomAt(2.6, nx, ny); }
            else { lastTap = { t: now, x: e.clientX, y: e.clientY }; if (selected >= 0) select(-1); }
          } else if (!fresh) { vel.yaw = vel.pitch = 0; }
        } else if (d.kind === 'pan') {
          if (fresh) { vel.px = clamp(d.vx || 0, -2500, 2500); vel.py = clamp(d.vy || 0, -2500, 2500); } else { vel.px = vel.py = 0; }
          el.style.cursor = 'grab';
        }
        kick();
      };
      el.addEventListener('pointerup', (e) => { endPointer(e); e.preventDefault(); });
      el.addEventListener('pointercancel', endPointer);
      el.addEventListener('pointerleave', (e) => { if (e.pointerType === 'mouse' && !drag && hoverIdx >= 0) setHover(-1, false); });
      el.addEventListener('contextmenu', (e) => e.preventDefault());
      el.addEventListener('blur', () => kick());
      const wheelFactor = (e) => {
        if (GC().wheelFactor) return GC().wheelFactor(e);
        let dy = e.deltaY * (e.deltaMode === 1 ? 33 : e.deltaMode === 2 ? 400 : 1);
        dy = clamp(dy, -300, 300); return Math.exp(-dy * (e.ctrlKey ? 0.012 : 0.0018));
      };
      el.addEventListener('wheel', (e) => {
        e.preventDefault(); stopTour();
        if (!e.ctrlKey && Math.abs(e.deltaX) > Math.abs(e.deltaY) * 1.5) { cancelMotion(); touched = true; panPx(-e.deltaX, 0); place(); poke(); return; }
        const [nx, ny] = ndc(e.clientX, e.clientY);
        zoomAt(wheelFactor(e), nx, ny);
      }, { passive: false });

      // ---------- keyboard ----------
      const tabList = () => { const r = []; for (const ci of clOrder) for (const i of members[ci]) if (filterVis[cl[i]]) r.push(i); return r; };
      const ensureVisible = (i) => {
        const m = 70;
        if (scrX[i] > m && scrX[i] < W - m && scrY[i] > m && scrY[i] < H - m && zvA[i] > 0.05) return;
        flyTo({ target: pos[i].clone() }, { dur: 600 });
      };
      const keyStep = 90;
      const panKey = (dx, dy) => {
        touched = true;
        const base = fly ? fly.to : cur();
        const w = 1 / ppuAt(base.dist);
        flyTo({ target: base.target.clone().addScaledVector(rightV, -dx * w).addScaledVector(upV, dy * w) }, { dur: 380 });
        poke();
      };
      const rotKey = (dx, dy) => {
        touched = true; clearView();
        const base = fly ? fly.to : cur();
        flyTo({ yaw: base.yaw - dx * 0.008, pitch: base.pitch + dy * 0.008 }, { dur: 420 });
        poke();
      };
      const onKey = (e) => {
        if (!host.isConnected || e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey) return;
        const t = e.target;
        if (t && (/^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName) || t.isContentEditable)) return;
        if (document.querySelector('.modal')) return;
        const onCanvas = t === el;
        let handled = true;
        switch (e.key) {
          case '+': case '=': stopTour(); zoomAt(1.5, 0, 0); break;
          case '-': case '_': stopTour(); zoomAt(1 / 1.5, 0, 0); break;
          case '0': case 'f': case 'F': stopTour(); api.fit(); break;
          case 'ArrowLeft': stopTour(); e.shiftKey ? rotKey(-keyStep, 0) : panKey(keyStep, 0); break;
          case 'ArrowRight': stopTour(); e.shiftKey ? rotKey(keyStep, 0) : panKey(-keyStep, 0); break;
          case 'ArrowUp': stopTour(); e.shiftKey ? rotKey(0, -keyStep) : panKey(0, keyStep); break;
          case 'ArrowDown': stopTour(); e.shiftKey ? rotKey(0, keyStep) : panKey(0, -keyStep); break;
          case 'Tab': {
            if (!onCanvas) { handled = false; break; }
            const list = tabList(); if (!list.length) { handled = false; break; }
            const at = list.indexOf(selected);
            const nx = at < 0 ? (e.shiftKey ? list.length - 1 : 0) : at + (e.shiftKey ? -1 : 1);
            if (nx < 0 || nx >= list.length) { handled = false; break; }   // let focus leave the graph at the ends
            stopTour(); select(list[nx]); ensureVisible(list[nx]); break;
          }
          case 'Enter': if (onCanvas && selected >= 0 && onOpen) { onOpen(nodes[selected].p); } else handled = false; break;
          case 'Escape': if (selected >= 0 && (onCanvas || t === document.body)) select(-1); else handled = false; break;
          default: handled = false;
        }
        if (handled) e.preventDefault();
      };
      document.addEventListener('keydown', onKey);

      // ---------- resize ----------
      const ro = new ResizeObserver(() => {
        resize();
        try {
          const p = computeFitDist();
          if (!touched && !fly && !entering) { applyPose({ yaw: HOME.yaw, pitch: HOME.pitch, dist: p.dist, target: p.target }); place(); }
        } catch { /* not ready yet */ }
        kick();
      });
      ro.observe(wrap);
      resize(); place();

      // ---------- the public API ----------
      const api = {
        zoom(f) { stopTour(); zoomAt(f, 0, 0); },
        zoomIn() { api.zoom(1.5); },
        zoomOut() { api.zoom(1 / 1.5); },
        fit() { stopTour(); spot = null; touched = false; if (!S.view) { S.view = 'front'; } fitView(true); emit(true); poke(); },
        goHome() {
          stopTour(); spot = null; touched = false; S.view = 'front'; spreadT = 1; select(-1, true); hoverIdx = -1; retarget();
          const ids = visibleIds(); const p = poseFor(ids.length ? ids : order, HOME.yaw, HOME.pitch, { spread: 1 });
          flyTo({ yaw: HOME.yaw, pitch: HOME.pitch, dist: p.dist, target: p.target }); emit(true); poke();
        },
        reset() { api.goHome(); },
        zoomTo(pct, animate = true) {
          stopTour(); touched = true;
          const d = clampD(fitDist / Math.max(0.05, pct / 100));
          if (animate && !reduce) { const a = anchorVec(0, 0); goal = { dist: d, anchor: a, C: cam.target.clone().addScaledVector(a, cam.dist) }; fly = null; poke(); } else { cam.dist = d; place(); kick(); emit(true); }
        },
        getZoomPercent() { return Math.round((fitDist / cam.dist) * 100); },
        getZoom() { return fitDist / cam.dist; },
        focusNode(path) { const i = idx.get(path); if (i === undefined) return false; stopTour(); focusNodeIdx(i); return true; },
        focusFolder(dir) {
          stopTour(); const ids = clusterIds(dir); if (!ids.length) return false;
          ids.forEach((i) => unhide(i)); touched = true; S.view = null;
          spot = ids;
          const pitch = 1.1, yaw = bestYaw(ids, pitch, areaAngle[clArea[cl[ids[0]]]] || 0, { minR: 22 });
          const p = capDist(ids, poseFor(ids, yaw, pitch, { minR: 22 }));
          flyTo({ yaw, pitch, dist: p.dist, target: p.target }); poke(); emit(true); return true;
        },
        setAreaFilter(keys) { setAreaFilter(keys); },
        setSearch(t) { setSearch(t); },
        getMatchCount() { return matchCount; },
        setLabelMode(m) { if (!['auto', 'all', 'folders', 'none'].includes(m)) return; S.labelMode = labelMode = m; kick(); emit(true); },
        setLinksVisible(v) { S.linksVisible = !!v; linkColDirty = true; kick(); emit(true); },
        getState,
        getCamera() { const p = fly ? fly.to : cur(); return { yaw: p.yaw, pitch: p.pitch, dist: p.dist, target: p.target.toArray(), spot: spot ? [...spot] : null }; },
        setCamera(c) {
          stopTour(); cancelMotion(); entering = false; touched = true; S.view = null; spot = c.spot;
          applyPose({ yaw: c.yaw, pitch: c.pitch, dist: c.dist, target: new V3().fromArray(c.target) }); place(); kick(); emit(true);
        },
        // Where things are on screen right now (client pixels): used by tests and tools.
        screenInfo() {
          const r = el.getBoundingClientRect(), out = [];
          for (let i = 0; i < N; i++) {
            if (op[i] < 0.3 || zvA[i] <= 0.05) continue;
            const lb = nodeLabels[i], show = lb.sp && lb.sp.visible && lb.a > 0.5;
            out.push({ id: nodes[i].p, x: r.left + scrX[i], y: r.top + scrY[i], r: rPx[i], label: show ? { x: r.left + scrX[i] + (lb.dx || 0), y: r.top + scrY[i] + lb.off, w: lb.hPx * lb.aspect, h: lb.hPx } : null });
          }
          const folders = [];
          for (let c = 0; c < C; c++) { const b = labelBox[c]; if (b && folderLabels[c].a > 0.2) folders.push({ ci: c, x: r.left + (b[0] + b[2]) / 2, y: r.top + (b[1] + b[3]) / 2, name: folderLabels[c].text }); }
          const halosOut = [];
          for (let c = 0; c < C; c++) { const hb = haloBox[c]; if (hb && cv[c] > 0.5) halosOut.push({ ci: c, name: folderLabels[c].text, x: r.left + hb[0], y: r.top + hb[1], r: hb[2] }); }
          return { w: W, h: H, dist: cam.dist, notes: out, folders, halos: halosOut };
        },
        randomNote() {
          const ids = []; for (let i = 0; i < N; i++) if (filterVis[cl[i]] && i !== selected) ids.push(i);
          if (!ids.length) return null;
          const i = ids[Math.floor(Math.random() * ids.length)];
          stopTour(); focusNodeIdx(i); return nodes[i].p;
        },
        setView(v) {
          const vw = VIEWS[v]; if (!vw) return;
          stopTour(); touched = true; S.view = v; spreadT = vw.spread; if (reduce) { /* handled by the loop */ }
          const far = cam.dist > fitDist * 0.7;
          const ids = visibleIds();
          const p = poseFor(ids.length ? ids : order, vw.yaw, vw.pitch, { spread: vw.spread });
          flyTo({ yaw: vw.yaw, pitch: vw.pitch, dist: far ? p.dist : cam.dist, target: far ? p.target : cam.target }, { dur: 1100 });
          emit(true); poke();
        },
        startTour, stopTour,
        exportPng() {
          return new Promise((res) => {
            try {
              place(); renderer.render(scene, camera);
              const c = document.createElement('canvas'); c.width = el.width; c.height = el.height;
              const g = c.getContext('2d'); g.fillStyle = col.bgCss; g.fillRect(0, 0, c.width, c.height); g.drawImage(el, 0, 0);
              c.toBlob((blob) => {
                if (!blob) { res(false); return; }
                const url = URL.createObjectURL(blob), a = document.createElement('a');
                a.href = url; a.download = 'brain-graph.png'; document.body.appendChild(a); a.click(); a.remove();
                setTimeout(() => URL.revokeObjectURL(url), 4000); res(true);
              }, 'image/png');
            } catch (err) { console.warn('export failed', err); res(false); }
          });
        },
        refreshColors() {
          readTheme();
          lineMat.color.set(0xffffff);
          nodeLabels.forEach((lb, i) => recolorSprite(lb, cl[i]));
          folderLabels.forEach((lb, c) => recolorSprite(lb, c));
          linkColDirty = true; kick();
        },
        destroy() {
          state.destroyed = true;
          cancelAnimationFrame(state.raf);
          clearTimeout(holdTimer);
          clearTimeout(settle);
          ro.disconnect();
          document.removeEventListener('keydown', onKey);
          for (const lb of nodeLabels) dropSprite(lb);
          for (const lb of folderLabels) dropSprite(lb);
          leadGeo.dispose(); leadMat.dispose(); quad.dispose(); ballMat.dispose(); lineGeo.dispose(); lineMat.dispose(); hiGeo.dispose(); hiMat.dispose();
          haloMats.forEach((m) => m.dispose()); haloTex.dispose(); ringTex.dispose();
          if (curRing) curRing.material.dispose();
          selRing.material.dispose();
          renderer.dispose();
          try { renderer.forceContextLoss(); } catch { /* already gone */ }
          wrap.remove();
        },
      };

      // ---------- start ----------
      // Apply what was set before three.js finished loading.
      const pre = { filter: S.filter, search: S.search, selected: S.selected, linksVisible: S.linksVisible, labelMode: S.labelMode, tour: S.autoTour };
      S.filter = null; S.search = '';
      labelMode = pre.labelMode;
      retarget();
      for (let i = 0; i < N; i++) { op[i] = opT[i]; hv[i] = hvT[i]; gl[i] = glT[i]; }
      if (pre.filter) { setAreaFilter(pre.filter, true); for (let i = 0; i < N; i++) op[i] = opT[i]; for (let c = 0; c < C; c++) cv[c] = cvT[c]; }
      if (pre.search) setSearch(pre.search);
      computeFitDist();
      {
        const p = poseFor(visibleIds().length ? visibleIds() : order, HOME.yaw, HOME.pitch, { spread: 1 });
        applyPose({ yaw: HOME.yaw, pitch: HOME.pitch, dist: p.dist, target: p.target }); place();
        if (!reduce) {   // entrance: the camera settles in a little while the balls pop in folder by folder
          cam.dist = p.dist * 1.2; place();
          fly = { t0: performance.now(), dur: 900, from: cur(), to: { yaw: HOME.yaw, pitch: HOME.pitch, dist: p.dist, target: p.target.clone() }, arc: 0 };
        }
      }
      t0 = performance.now();
      if (pre.selected && idx.has(pre.selected)) select(idx.get(pre.selected), true);
      emit(true);
      kick();
      return api;
    }

    const later = (name, dflt) => (...a) => { if (state.api) return state.api[name](...a); queue.push([name, a]); return dflt; };
    const pub = {
      zoom: later('zoom'), zoomIn: later('zoomIn'), zoomOut: later('zoomOut'), reset: later('reset'), fit: later('fit'), goHome: later('goHome'),
      zoomTo: later('zoomTo'), getZoomPercent() { return state.api ? state.api.getZoomPercent() : S.zoomPercent; },
      getZoom() { return state.api ? state.api.getZoom() : 1; },
      focusNode: later('focusNode', false), focusFolder: later('focusFolder', false),
      setAreaFilter(keys) { if (state.api) state.api.setAreaFilter(keys); else S.filter = Array.isArray(keys) && keys.length ? [...keys] : null; },
      setSearch(t) { if (state.api) state.api.setSearch(t); else S.search = String(t || ''); },
      getMatchCount() { return state.api ? state.api.getMatchCount() : nodes.length; },
      getCamera() { return state.api ? state.api.getCamera() : null; }, setCamera: later('setCamera'),
      setLabelMode(m) { if (state.api) state.api.setLabelMode(m); else if (['auto', 'all', 'folders', 'none'].includes(m)) S.labelMode = m; },
      setLinksVisible(v) { if (state.api) state.api.setLinksVisible(v); else S.linksVisible = !!v; },
      getState() { return state.api ? state.api.getState() : { zoomPercent: 100, mode: '3d', selected: S.selected, labelMode: S.labelMode, linksVisible: S.linksVisible, filter: S.filter ? [...S.filter] : null, search: S.search, autoTour: S.autoTour, view: S.view }; },
      randomNote() { return state.api ? state.api.randomNote() : null; },
      setView: later('setView'), startTour: later('startTour'), stopTour() { if (state.api) state.api.stopTour(); else S.autoTour = false; },
      exportPng() { return state.api ? state.api.exportPng() : Promise.resolve(false); },
      refreshColors() { if (state.api) state.api.refreshColors(); },
      destroy() { state.destroyed = true; if (state.api) state.api.destroy(); else wrap.remove(); },
      screenInfo() { return state.api ? state.api.screenInfo() : null; },
    };
    host.graphApi = pub;   // lets tools and tests reach the running graph
    return pub;
  }
  window.Graph3D = { mount };
})();
