'use strict';
// 3D note graph (three.js). Same interface as graph.js: mount(host, opts) -> { zoom(f), zoomIn, zoomOut, reset, fit, getZoom, refreshColors, destroy }.
// Live force layout: notes with more links sit closer to the middle and are bigger. Folders are colored and labeled as clusters.
// Drag a note to move it, drag empty space to rotate, right-drag to move, scroll/pinch to zoom, click a folder name to fly to it, click a note to open it.
(function () {
  let THREE = null;
  let loading = null;
  const loadThree = () => loading || (loading = import('/vendor/three.module.js').then((m) => (THREE = m)));

  const cssVar = (name, fallback) => getComputedStyle(document.documentElement).getPropertyValue(name).trim() || fallback;
  const tidy = (x) => x.replace(/^\d+_/, '').replace(/^_+/, '').replace(/_/g, ' ').trim();
  const lastName = (dir) => tidy(dir.split('/').pop());
  // Two folders with the same name (Hearth/Reference, Oxide/Reference) get their parent's name in front.
  const makeClusterName = (all) => {
    const dupes = new Set(all.filter((c, i) => c && all.some((d, j) => j !== i && d && lastName(d) === lastName(c))).map(lastName));
    return (dir) => {
      if (!dir) return 'Start';
      const parts = dir.split('/');
      return dupes.has(lastName(dir)) && parts.length > 1 ? tidy(parts[parts.length - 2]) + ' / ' + lastName(dir) : lastName(dir);
    };
  };

  // A text sprite drawn on a canvas. Used for note names and cluster names.
  function textSprite(text, { size = 28, color = '#ffffff', weight = '500', alpha = 1, halo = 'rgba(0,0,0,0.85)' } = {}) {
    const c = document.createElement('canvas');
    const g = c.getContext('2d');
    const font = `${weight} ${size}px system-ui, sans-serif`;
    g.font = font;
    const w = Math.ceil(g.measureText(text).width) + 16;
    const h = Math.ceil(size * 1.5);
    c.width = w; c.height = h;
    g.font = font;
    g.textBaseline = 'middle';
    g.shadowColor = halo; g.shadowBlur = 5;
    g.fillStyle = color;
    g.globalAlpha = alpha;
    g.fillText(text, 8, h / 2);
    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    const mat = new THREE.SpriteMaterial({ map: tex, transparent: true, depthWrite: false });
    const sp = new THREE.Sprite(mat);
    sp.userData.aspect = w / h;
    return sp;
  }

  function mount(host, opts) {
    const { edges, label, onOpen, current } = opts;
    // Same layout every time: fixed node order and a seeded random generator.
    const nodes = [...opts.nodes].sort((a, b) => (a.p < b.p ? -1 : a.p > b.p ? 1 : 0));
    let seed = 12345;
    const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
    const state = { destroyed: false, raf: 0, api: null };
    const wrap = document.createElement('div');
    wrap.className = 'graph3d';
    wrap.style.cssText = 'position:absolute;inset:0;';
    host.appendChild(wrap);

    loadThree().then(() => { if (!state.destroyed) build(); }).catch((err) => {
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

      // Folder (cluster) of each note, and one color per folder.
      const topOf = (p) => (p.includes('/') ? p.slice(0, p.lastIndexOf('/')) : '');   // the note's folder path: each folder is its own cluster
      const clusters = [...new Set(nodes.map((n) => topOf(n.p)))];
      const colorOfCluster = new Map(clusters.map((c, i) => [c, new THREE.Color(GraphColors.folderColor(c))]));
      const clusterOf = nodes.map((n) => topOf(n.p));
      GraphColors.legend(host, nodes.map((n) => n.p));
      const clusterName = makeClusterName(clusters);

      // Live simulation state.
      const pos = nodes.map(() => new THREE.Vector3((rnd() - 0.5) * 80, (rnd() - 0.5) * 80, (rnd() - 0.5) * 80));
      const vel = nodes.map(() => new THREE.Vector3());
      const pinned = new Array(N).fill(false);
      let alpha = 1;
      const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
      const _d = new THREE.Vector3();

      const scene = new THREE.Scene();
      const camera = new THREE.PerspectiveCamera(50, 1, 0.2, 40000);
      const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
      renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
      wrap.appendChild(renderer.domElement);
      const el = renderer.domElement;
      el.style.touchAction = 'none';
      el.style.width = '100%'; el.style.height = '100%';   // setSize(..., false) leaves the CSS size alone: without this a sharp (dpr 2-3) phone screen shows the canvas 2-3x too big

      // Notes: spheres plus a name label.
      const lineColor = cssVar('--muted', '#777777');
      const textColor = cssVar('--text', '#222222');
      const haloColor = cssVar('--bg', '#ffffff');
      const nodeMeshes = nodes.map((n, i) => {
        const size = 1.1 + Math.min(3.2, Math.sqrt(deg[i]) * 0.8);
        const mesh = new THREE.Mesh(new THREE.SphereGeometry(size, 20, 14), new THREE.MeshBasicMaterial({ color: colorOfCluster.get(clusterOf[i]), transparent: true }));
        const title = label ? label(n.p) : n.p;
        const name = String(title).split('/').pop().replace(/\.md$/i, '');
        const sprite = textSprite(name.length > 26 ? name.slice(0, 25) + '…' : name, { size: 44, color: textColor, weight: '500', halo: haloColor });
        sprite.scale.set(sprite.userData.aspect * 5.4, 5.4, 1);
        sprite.position.set(0, -(size + 2.4), 0);   // the name sits under its ball
        mesh.add(sprite);
        const s = (wrap.clientWidth || 800) < 600 ? 1.7 : 1;   // bigger dots and labels on phones
        mesh.scale.setScalar(s);
        mesh.userData = { i, p: n.p, title, s, sprite, size };
        scene.add(mesh);
        return mesh;
      });

      // Edges.
      const lineGeo = new THREE.BufferGeometry();
      const arr = new Float32Array(Math.max(1, links.length) * 6);
      lineGeo.setAttribute('position', new THREE.BufferAttribute(arr, 3));
      const lineMat = new THREE.LineBasicMaterial({ color: lineColor, transparent: true, opacity: 0.3 });
      const lines = new THREE.LineSegments(lineGeo, lineMat);
      scene.add(lines);
      const adj = nodes.map(() => new Set());
      for (const [a, b] of links) { adj[a].add(b); adj[b].add(a); }
      // Bright edges for the note you point at (its own links only).
      const hiGeo = new THREE.BufferGeometry();
      const hiArr = new Float32Array(Math.max(1, links.length) * 6);
      hiGeo.setAttribute('position', new THREE.BufferAttribute(hiArr, 3));
      const hiLines = new THREE.LineSegments(hiGeo, new THREE.LineBasicMaterial({ color: cssVar('--text', '#222222'), transparent: true, opacity: 0.85 }));
      hiLines.visible = false; hiLines.frustumCulled = false; lines.frustumCulled = false;
      scene.add(hiLines);
      // A ring around the note you came from, so you can find it.
      const curIdx = current ? idx.get(current) : undefined;
      let ring = null;
      if (curIdx !== undefined) {
        const c = document.createElement('canvas'); c.width = c.height = 128;
        const g = c.getContext('2d'); g.strokeStyle = '#ffffff'; g.lineWidth = 8; g.beginPath(); g.arc(64, 64, 54, 0, Math.PI * 2); g.stroke();
        const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace;
        ring = new THREE.Sprite(new THREE.SpriteMaterial({ map: t, transparent: true, depthTest: false, opacity: 0.9 }));
        scene.add(ring);
      }

      // Cluster labels: one big faint label per folder, placed at the average position of its notes.
      const clusterLabels = clusters.map((c) => {
        const sp = textSprite(clusterName(c), { size: 64, color: '#' + colorOfCluster.get(c).getHexString(), weight: '700', alpha: 0.9, halo: haloColor });
        sp.scale.set(sp.userData.aspect * 7.5, 7.5, 1);
        sp.userData.cluster = c;
        scene.add(sp);
        return sp;
      });

      const clusterByCount = [...clusterLabels].sort((a, b) => clusterOf.filter((c) => c === b.userData.cluster).length - clusterOf.filter((c) => c === a.userData.cluster).length);
      const orbit = { yaw: 0.0, pitch: 0.08, dist: 320, target: new THREE.Vector3() };
      const DMIN = 4;                 // fly in until one note fills the screen
      let DMAX = 2500, fitDist = 320; // fly out until the whole vault is a small map (set by fit)
      const place = () => {
        const cp = Math.cos(orbit.pitch);
        camera.position.set(
          orbit.target.x + orbit.dist * cp * Math.sin(orbit.yaw),
          orbit.target.y + orbit.dist * Math.sin(orbit.pitch),
          orbit.target.z + orbit.dist * cp * Math.cos(orbit.yaw)
        );
        camera.lookAt(orbit.target);
      };

      const resize = () => {
        const w = wrap.clientWidth || 300, h = wrap.clientHeight || 300;
        renderer.setSize(w, h, false);
        camera.aspect = w / h;
        camera.updateProjectionMatrix();
      };
      const ro = new ResizeObserver(() => { resize(); try { if (!touched) fit(); kick(); } catch { /* not ready yet */ } });
      ro.observe(wrap);
      resize(); place();

      // One simulation step: repulsion between notes, springs along links, a weak pull to the middle.
      // Notes in the same folder repel only a little, so a cluster stays tight. Clusters repel each other strongly.
      const clusterIndex = new Map(clusters.map((c, i) => [c, i]));
      const cIdx = clusterOf.map((c) => clusterIndex.get(c));
      const centroid = clusters.map(() => new THREE.Vector3());
      const counts = new Array(clusters.length).fill(0);
      function step(k) {
        const rep = 260 * k;
        for (let i = 0; i < N; i++) {
          for (let j = i + 1; j < N; j++) {
            const d = _d.subVectors(pos[i], pos[j]);
            const dist2 = Math.max(d.lengthSq(), 0.5);
            const same = cIdx[i] === cIdx[j];
            d.multiplyScalar((same ? 0.25 : 1) * rep / dist2 / Math.sqrt(dist2));
            vel[i].add(d); vel[j].sub(d);
          }
        }
        // Push whole clusters apart: move the centroids away from each other, and carry their notes along.
        centroid.forEach((c) => c.set(0, 0, 0));
        counts.fill(0);
        for (let i = 0; i < N; i++) { centroid[cIdx[i]].add(pos[i]); counts[cIdx[i]]++; }
        for (let c = 0; c < clusters.length; c++) if (counts[c]) centroid[c].divideScalar(counts[c]);
        const clusterPush = new Array(clusters.length).fill(0).map(() => new THREE.Vector3());
        for (let a = 0; a < clusters.length; a++) {
          for (let b = a + 1; b < clusters.length; b++) {
            const d = _d.subVectors(centroid[a], centroid[b]);
            const dist2 = Math.max(d.lengthSq(), 0.5);
            const f = (900 * k) / dist2 / Math.sqrt(dist2);
            d.multiplyScalar(f);
            clusterPush[a].add(d); clusterPush[b].sub(d);
          }
        }
        for (let i = 0; i < N; i++) vel[i].addScaledVector(clusterPush[cIdx[i]], 1 / Math.max(1, counts[cIdx[i]]) * 4);
        for (const [a, b] of links) {
          const d = _d.subVectors(pos[b], pos[a]);
          const len = d.length() || 0.01;
          d.multiplyScalar(((len - 16) * 0.05 * k) / len);
          vel[a].add(d); vel[b].sub(d);
        }
        for (let i = 0; i < N; i++) {
          vel[i].addScaledVector(pos[i], -0.002 * k);
          vel[i].multiplyScalar(0.82);
          if (!pinned[i]) pos[i].addScaledVector(vel[i], 0.6);
        }
      }

      function updateScene() {
        for (let i = 0; i < N; i++) nodeMeshes[i].position.copy(pos[i]);
        links.forEach(([a, b], k) => {
          arr.set([pos[a].x, pos[a].y, pos[a].z, pos[b].x, pos[b].y, pos[b].z], k * 6);
        });
        lineGeo.attributes.position.needsUpdate = true;
        lineGeo.setDrawRange(0, links.length * 2);
        // Place each cluster label at the average of its notes.
        for (const sp of clusterLabels) {
          const c = sp.userData.cluster;
          let sx = 0, sy = 0, sz = 0, cnt = 0, topY = -1e9;
          for (let i = 0; i < N; i++) if (clusterOf[i] === c) { sx += pos[i].x; sy += pos[i].y; sz += pos[i].z; cnt++; topY = Math.max(topY, pos[i].y); }
          if (cnt) sp.position.set(sx / cnt, topY + 6, sz / cnt);
        }
      }

      // Fixed, tidy layout (the same every time): each folder is a small ball of notes (most linked note in the middle),
      // and the balls sit on a bigger sphere around the largest folder.
      (function layout3d() {
        const GOLD = Math.PI * (3 - Math.sqrt(5));
        const members = clusters.map((c, ci) => nodes.map((n, i) => i).filter((i) => cIdx[i] === ci).sort((a, b) => deg[b] - deg[a] || (a - b)));
        const SPACE = 9.5;   // distance between notes in a folder: wide enough that every name fits under its ball
        const rad = members.map((m) => 9 + SPACE * Math.sqrt(Math.max(1, m.length - 0.5)) * 0.85);
        const order = clusters.map((c, ci) => ci).sort((a, b) => members[b].length - members[a].length || (a - b));
        const centers = new Array(clusters.length);
        const rmax = Math.max(...rad);
        const M = order.length - 1;
        const cell = 2 * rmax + 30;   // folders sit on a flat disc (a little up and down), so from the front it reads like the 2D map
        const Rs = Math.max(rad[order[0]] + rmax + 14, Math.sqrt((Math.max(1, M) * cell * cell) / Math.PI) * 1.05);
        centers[order[0]] = new THREE.Vector3();
        order.slice(1).forEach((ci, k) => {
          const r = Math.sqrt((k + 0.7) / (M + 0.2)), a = k * GOLD;
          centers[ci] = new THREE.Vector3(Math.cos(a) * r * Rs, Math.sin(a) * r * Rs, ((k % 3) - 1) * rmax * 0.5);   // the map faces the camera; depth only separates neighbours
        });
        // Push folders apart until no two balls touch (same result every time), and shape the whole map like the screen.
        const asp = Math.sqrt(Math.min(1.9, Math.max(0.55, (wrap.clientWidth || 800) / (wrap.clientHeight || 600))));
        centers.forEach((c) => { c.x *= asp; c.y /= asp; });
        for (let it = 0; it < 400; it++) {
          let moved = false;
          for (let a = 0; a < centers.length; a++) for (let b = a + 1; b < centers.length; b++) {
            const dx = centers[b].x - centers[a].x, dz = centers[b].y - centers[a].y;
            const d = Math.hypot(dx, dz) || 0.01, need = rad[a] + rad[b] + 16;
            if (d < need) { const f = (need - d) / 2 / d; centers[a].x -= dx * f; centers[a].y -= dz * f; centers[b].x += dx * f; centers[b].y += dz * f; moved = true; }
          }
          if (!moved) break;
        }
        members.forEach((m, ci) => {
          m.forEach((i, k) => {
            if (k === 0) { pos[i].copy(centers[ci]); return; }
            // A flat spiral facing the camera (most linked note in the middle), so names under the balls do not overlap.
            const rr = SPACE * Math.sqrt(k), a = k * GOLD;
            pos[i].set(centers[ci].x + Math.cos(a) * rr, centers[ci].y + Math.sin(a) * rr, centers[ci].z + ((k % 3) - 1) * 1.2);
          });
        });
      })();
      updateScene();
      // Fit: pick a distance so every note fits on screen, for the narrowest side (phones are tall and narrow).
      const tanH = Math.tan((camera.fov * Math.PI) / 360);
      const clampD = (d) => Math.max(DMIN, Math.min(DMAX, d));
      const distFor = (R) => {   // camera distance at which a sphere of radius R fits the screen
        const aspect = camera.aspect || 1;
        const vfov = (camera.fov * Math.PI) / 180;
        const hfov = 2 * Math.atan(Math.tan(vfov / 2) * aspect);
        return (R + 8) / Math.sin(Math.min(vfov, hfov) / 2);
      };
      const homePose = { yaw: 0.0, pitch: 0.08 };
      let goal = null;           // animated target: { dist, target, anchor, C, yaw, pitch }
      let renderDirty = true, lastTs = 0;
      const kick = () => { renderDirty = true; if (!state.raf && !state.destroyed) state.raf = requestAnimationFrame(loop); };
      const pxPerUnit = (d) => (wrap.clientHeight || 600) / (2 * Math.max(0.01, d) * tanH);   // screen pixels per world unit at distance d
      const fitPose = () => {
        // Frame everything: every ball AND every name (so no name is cut off at the edge), inside the free part of the screen
        // (on a phone the legend is at the top and the zoom bar, hint line and bottom nav at the bottom).
        const W3 = wrap.clientWidth || 800, H3 = wrap.clientHeight || 600;
        const padT = GraphColors.pads(W3).top, padB = GraphColors.pads(W3).bottom;
        const hwPx = W3 / 2 - 14, huPx = Math.max(60, (H3 - padT - padB) / 2 - 8);
        let zc = 0; for (const p of pos) zc += p.z; zc /= Math.max(1, N);
        let d = 40, cx = 0, cy = 0;
        // Names get bigger on screen when far away (see the loop), so measure with the size they will really have: two passes.
        let fc = 1, fn = 1;
        for (let pass = 0; pass < 3; pass++) {
          const boxes = [];
          for (let i = 0; i < N; i++) {
            const m = nodeMeshes[i], sp = m.userData.sprite, s = m.userData.s, size = m.userData.size * s;
            const hw = (sp.userData.aspect * 5.4 * 1.25 * s * fn) / 2;
            boxes.push([pos[i].x - Math.max(hw, size), pos[i].y - size - 9 * s * fn, pos[i].x + Math.max(hw, size), pos[i].y + size, pos[i].z]);
          }
          for (const sp of clusterLabels) {
            const hw = (sp.userData.aspect * 7.5 * 1.1 * fc) / 2;
            boxes.push([sp.position.x - hw, sp.position.y - 4, sp.position.x + hw, sp.position.y + 8 * fc, sp.position.z]);
          }
          let x0 = 1e9, x1 = -1e9, y0 = 1e9, y1 = -1e9;
          for (const b of boxes) { x0 = Math.min(x0, b[0]); x1 = Math.max(x1, b[2]); y0 = Math.min(y0, b[1]); y1 = Math.max(y1, b[3]); }
          cx = (x0 + x1) / 2; cy = (y0 + y1) / 2;
          d = 40;
          for (const b of boxes) {
            const wn = Math.max(Math.abs(b[0] - cx), Math.abs(b[2] - cx)), hn = Math.max(Math.abs(b[1] - cy), Math.abs(b[3] - cy));
            const dW = (wn * H3) / (2 * tanH * hwPx), dH = (hn * H3) / (2 * tanH * huPx);
            d = Math.max(d, Math.max(dW, dH) + (b[4] - zc));   // notes nearer the camera look bigger: back off a little
          }
          d = Math.min(d * 1.02, 4000);
          const ppu = pxPerUnit(d), natC = 0.67 * 7.5 * ppu, natN = 0.67 * 5.4 * ppu * (nodeMeshes[0] ? nodeMeshes[0].userData.s : 1);
          fc = Math.max(1, Math.min(3, 14 / natC)); fn = natN < 10 ? Math.min(1.7, 10 / natN) : 1;
        }
        fitDist = d; DMAX = Math.max(1500, d * 8);
        return { dist: d, target: new THREE.Vector3(cx, cy + (padT - padB) / 2 / pxPerUnit(d), zc) };
      };
      const fit = (animate = false) => {
        const f = fitPose();
        if (animate && !reduce) {
          goal = { dist: f.dist, target: f.target, anchor: null, yaw: homePose.yaw, pitch: homePose.pitch };
        } else {
          goal = null;
          orbit.target.copy(f.target); orbit.dist = f.dist; orbit.yaw = homePose.yaw; orbit.pitch = homePose.pitch; place();
        }
        kick();
      };
      alpha = 0;
      const home = pos.map((p) => p.clone());     // the settled layout: a dragged note springs back here
      const homing = new Array(N).fill(false);
      let touched = false;                          // once you move the camera, a resize no longer re-fits it
      fit();

      // ----- camera helpers -----
      const _r = new THREE.Vector3(), _u = new THREE.Vector3(), _a = new THREE.Vector3();
      // Vector from the screen centre to the point under the cursor, per unit of distance (cursor in -1..1 screen coordinates).
      const anchorVec = (nx, ny) => {
        _r.set(1, 0, 0).applyQuaternion(camera.quaternion); _u.set(0, 1, 0).applyQuaternion(camera.quaternion);
        return _a.set(0, 0, 0).addScaledVector(_r, nx * (camera.aspect || 1) * tanH).addScaledVector(_u, ny * tanH).clone();
      };
      const ndc = (clientX, clientY) => { const r = el.getBoundingClientRect(); return [((clientX - r.left) / r.width) * 2 - 1, -((clientY - r.top) / r.height) * 2 + 1]; };
      // Zoom so the point under the cursor stays under the cursor (animated).
      const zoomAt = (f, nx, ny) => {
        touched = true;
        const d1 = clampD((goal ? goal.dist : orbit.dist) / f);
        const a = anchorVec(nx, ny);
        goal = { dist: d1, anchor: a, C: orbit.target.clone().addScaledVector(a, orbit.dist) };
        kick();
      };
      const zoomNow = (dNew, nx, ny) => {   // same, immediately (used while pinching)
        const a = anchorVec(nx, ny), d1 = clampD(dNew);
        orbit.target.addScaledVector(a, orbit.dist - d1); orbit.dist = d1;
      };
      const panPx = (dx, dy) => {   // move the view by a screen distance (content follows the finger)
        const w = 1 / pxPerUnit(orbit.dist);
        _r.set(1, 0, 0).applyQuaternion(camera.quaternion); _u.set(0, 1, 0).applyQuaternion(camera.quaternion);
        orbit.target.addScaledVector(_r, -dx * w).addScaledVector(_u, dy * w);
      };
      const panGoal = (dx, dy) => {   // animated pan (keyboard)
        touched = true;
        const base = goal && !goal.anchor && goal.target ? goal.target : orbit.target;
        const w = 1 / pxPerUnit(goal ? goal.dist : orbit.dist);
        _r.set(1, 0, 0).applyQuaternion(camera.quaternion); _u.set(0, 1, 0).applyQuaternion(camera.quaternion);
        const t = base.clone().addScaledVector(_r, -dx * w).addScaledVector(_u, dy * w);
        goal = { dist: goal ? goal.dist : orbit.dist, target: t, anchor: null };
        kick();
      };
      const rotateBy = (dx, dy) => {
        touched = true; goal = null;
        orbit.yaw -= dx * 0.008; orbit.pitch = Math.max(-1.4, Math.min(1.4, orbit.pitch + dy * 0.008));
        place(); kick();
      };
      // Fly to one folder so it fills the screen.
      const focusCluster = (c) => {
        const ids = []; for (let i = 0; i < N; i++) if (clusterOf[i] === c) ids.push(i);
        if (!ids.length) return;
        const ctr = new THREE.Vector3(); ids.forEach((i) => ctr.add(pos[i])); ctr.divideScalar(ids.length);
        let R = 0; ids.forEach((i) => { R = Math.max(R, pos[i].distanceTo(ctr)); });
        touched = true;
        goal = { dist: clampD(distFor(R + 4) * 0.8), target: ctr, anchor: null };
        kick();
      };

      // Pointer: drag a note to move it, drag empty space to rotate, a click on a note opens it.
      const ray = new THREE.Raycaster();
      const mouse = new THREE.Vector2();
      const plane = new THREE.Plane();
      const hit = new THREE.Vector3();
      let drag = null; // { kind: 'node'|'orbit'|'pan'|'pending', node?, x, y, moved }
      let hovered = null;

      // Screen-space pick: the note whose dot is closest to the pointer, within a finger-sized radius.
      const tmpV = new THREE.Vector3(), tmpV2 = new THREE.Vector3();
      const pickNode = (radius = 22) => {
        const r = el.getBoundingClientRect();
        let best = null, bestD = radius * radius;
        for (const m of nodeMeshes) {
          tmpV.copy(m.position).project(camera);
          if (tmpV.z > 1) continue;
          const sx = (tmpV.x + 1) / 2 * r.width, sy = (1 - tmpV.y) / 2 * r.height;
          const dx = sx - (mouse.px - r.left), dy = sy - (mouse.py - r.top);
          const d = dx * dx + dy * dy;
          if (d < bestD) { bestD = d; best = m; }
        }
        return best;
      };
      // A folder name under the pointer (they are sprites, so test them in screen space).
      const pickLabel = () => {
        const r = el.getBoundingClientRect();
        for (const sp of clusterLabels) {
          if (!sp.visible) continue;
          tmpV.copy(sp.position).project(camera);
          if (tmpV.z > 1) continue;
          const d = camera.position.distanceTo(sp.position), k = pxPerUnit(d);
          const hw = (sp.scale.x * k) / 2 * 0.9, hh = (sp.scale.y * k) / 2 * 0.8;
          const sx = (tmpV.x + 1) / 2 * r.width, sy = (1 - tmpV.y) / 2 * r.height;
          if (Math.abs(sx - (mouse.px - r.left)) < hw && Math.abs(sy - (mouse.py - r.top)) < hh) return sp.userData.cluster;
        }
        return null;
      };
      let focus = -1;
      const setFocus = (i) => {
        if (i === focus) return;
        focus = i;
        hiLines.visible = i >= 0;
        lineMat.opacity = i >= 0 ? 0.07 : 0.3;
        kick();
      };
      const showHover = (m) => {
        setFocus(m ? m.userData.i : (drag && drag.node ? drag.node.userData.i : -1));
        if (!m) { if (hovered) { hovered.scale.setScalar(hovered.userData.s); hovered = null; kick(); } el.style.cursor = pickLabel() !== null ? 'pointer' : 'grab'; return; }
        if (hovered !== m) { if (hovered) hovered.scale.setScalar(hovered.userData.s); hovered = m; m.scale.setScalar(m.userData.s * 1.35); kick(); }
        el.style.cursor = 'pointer';
      };

      // Pointers: mouse drag / one finger rotates (or drags a note), two fingers pinch to zoom and move, right-drag or Shift-drag moves.
      // On a touch screen a finger that lands on a note and moves ROTATES the view; hold still for a moment to pick the note up.
      const pts = new Map();
      let pinch = null, lastTap = null, holdTimer = 0;
      const touchDevice = GraphColors.isTouch();
      const setMouse = (e) => { mouse.px = e.clientX; mouse.py = e.clientY; };
      const mid = () => { const [a, b] = [...pts.values()]; return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, d: Math.max(10, Math.hypot(a.x - b.x, a.y - b.y)) }; };
      const grabNode = (m) => {
        const i = m.userData.i;
        pinned[i] = true; homing[i] = false;
        // Plane through the note, facing the camera, so the note follows the pointer in 3D.
        plane.setFromNormalAndCoplanarPoint(camera.getWorldDirection(new THREE.Vector3()).negate(), pos[i]);
        setFocus(i);
      };
      const dropNode = () => { if (drag && drag.node && drag.kind === 'node') { const i = drag.node.userData.i; pinned[i] = false; homing[i] = true; setFocus(-1); kick(); } };

      el.addEventListener('pointerdown', (e) => {
        if (e.pointerType === 'mouse' && e.button > 2) return;
        setMouse(e);
        pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
        el.setPointerCapture(e.pointerId);
        touched = true; goal = null; clearTimeout(holdTimer);
        if (pts.size === 2) {
          // Second finger: switch to pinch, and stop any node drag.
          dropNode(); drag = null; lastTap = null;
          const m = mid();
          pinch = { d: m.d, x: m.x, y: m.y };
          return;
        }
        if (pts.size > 2) return;
        const touch = e.pointerType !== 'mouse';
        if (!touch && (e.button === 2 || e.button === 1 || e.shiftKey)) { drag = { kind: 'pan', x: e.clientX, y: e.clientY, sx: e.clientX, sy: e.clientY, moved: 0 }; el.style.cursor = 'move'; return; }
        let m = pickNode(touch ? 28 : 26);
        if (m && !pickNode(12) && pickLabel() !== null) m = null;   // a folder name wins over a note that is only near
        drag = { kind: m ? (touch ? 'pending' : 'node') : 'orbit', node: m, touch, x: e.clientX, y: e.clientY, moved: 0 };
        if (m && !touch) grabNode(m);
        if (m && touch) {
          holdTimer = setTimeout(() => {
            if (drag && drag.kind === 'pending' && drag.moved < 8 && pts.size === 1) {
              drag.kind = 'node'; drag.held = true; grabNode(drag.node);
              if (navigator.vibrate) try { navigator.vibrate(12); } catch { /* not supported */ }
            }
          }, 380);
        }
      });
      el.addEventListener('pointermove', (e) => {
        setMouse(e);
        if (pts.has(e.pointerId)) pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
        if (pinch && pts.size >= 2) {
          const m = mid();
          goal = null; touched = true;
          const [nx, ny] = ndc(m.x, m.y);
          panPx(m.x - pinch.x, m.y - pinch.y);
          zoomNow(orbit.dist * (pinch.d / m.d), nx, ny);
          pinch.d = m.d; pinch.x = m.x; pinch.y = m.y;
          place(); kick();
          return;
        }
        if (!drag) { if (e.pointerType === 'mouse') showHover(pickNode(22)); return; }
        const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
        drag.moved += Math.abs(dx) + Math.abs(dy);
        drag.x = e.clientX; drag.y = e.clientY;
        if (drag.kind === 'pending' && drag.moved > 8) { clearTimeout(holdTimer); drag.kind = 'orbit'; drag.node = null; drag.slid = true; }
        if (drag.kind === 'node') {
          const r = el.getBoundingClientRect();
          mouse.x = ((e.clientX - r.left) / r.width) * 2 - 1;
          mouse.y = -((e.clientY - r.top) / r.height) * 2 + 1;
          ray.setFromCamera(mouse, camera);
          if (ray.ray.intersectPlane(plane, hit)) {
            const i = drag.node.userData.i;
            pos[i].copy(hit); vel[i].set(0, 0, 0);
          }
          kick();
        } else if (drag.kind === 'pan') {
          panPx(dx, dy); place(); kick();
        } else if (drag.kind === 'orbit' && (drag.moved > 3 || drag.slid)) {
          orbit.yaw -= dx * 0.008;
          orbit.pitch = Math.max(-1.4, Math.min(1.4, orbit.pitch + dy * 0.008));
          place(); kick();
        }
      });
      const endPointer = (e) => {
        const had = pts.delete(e.pointerId);
        clearTimeout(holdTimer);
        if (pinch) { if (pts.size < 2) { pinch = null; drag = null; } return; }
        if (!had) return;
        const d = drag; drag = null;
        if (!d) return;
        const tap = e.type === 'pointerup' && d.moved < 10;
        if (d.kind === 'node') {
          const i = d.node.userData.i;
          pinned[i] = false;
          // A tap (little or no movement) opens the note; a real drag (or a long press) sends the note back to its place.
          if (tap && !d.held && onOpen) onOpen(d.node.userData.p); else homing[i] = true;
          setFocus(-1); kick();
        } else if (d.kind === 'pending' && tap) {
          if (onOpen) onOpen(d.node.userData.p);
        } else if (d.kind === 'orbit' && tap) {
          setMouse(e);
          const c = pickLabel(), now = performance.now(), [nx, ny] = ndc(e.clientX, e.clientY);
          if (c !== null) { focusCluster(c); lastTap = null; }
          else if (lastTap && now - lastTap.t < 330 && Math.hypot(e.clientX - lastTap.x, e.clientY - lastTap.y) < 32) { zoomAt(2.6, nx, ny); lastTap = null; }
          else lastTap = { t: now, x: e.clientX, y: e.clientY };
        }
        if (d.kind === 'pan') el.style.cursor = 'grab';
      };
      el.addEventListener('pointerup', (e) => { endPointer(e); e.preventDefault(); });
      el.addEventListener('pointercancel', endPointer);
      el.addEventListener('pointerleave', (e) => { if (e.pointerType === 'mouse' && !drag && hovered) showHover(null); });
      el.addEventListener('contextmenu', (e) => e.preventDefault());

      el.addEventListener('wheel', (e) => {
        e.preventDefault();
        if (!e.ctrlKey && Math.abs(e.deltaX) > Math.abs(e.deltaY) * 1.5) { goal = null; touched = true; panPx(-e.deltaX, 0); place(); kick(); return; }   // sideways trackpad swipe = move
        const [nx, ny] = ndc(e.clientX, e.clientY);
        zoomAt(GraphColors.wheelFactor(e), nx, ny);
      }, { passive: false });

      // ----- controls: zoom pill, keyboard, hint line -----
      const api = {
        zoom(f) { zoomAt(f, 0, 0); },
        fit() { touched = false; fit(true); },
      };
      const ui = GraphColors.controls(host, api);
      const hintUi = GraphColors.hint(host, '3d');
      const stopKeys = GraphColors.keys(host, { zoom: api.zoom, fit: api.fit, pan: panGoal, rotate: rotateBy });

      // Text that stays readable: names shrink when you fly very close, grow a little when far, and fade when tiny; folder names grow when far so they never vanish.
      const NOTE_MAX = 18, FOLDER_MIN = 14, FOLDER_MAX = 26;
      const yawDiff = (a, b) => { let d = b - a; while (d > Math.PI) d -= 2 * Math.PI; while (d < -Math.PI) d += 2 * Math.PI; return d; };

      // Animation loop: runs only while something moves (camera animation, nodes springing back, name fades) or the view changed.
      function loop(ts) {
        state.raf = 0;
        if (state.destroyed) return;
        const dt = lastTs ? Math.min(0.05, (ts - lastTs) / 1000) : 0.016;
        lastTs = ts;
        let more = false;
        // Animated zoom / move: exponential ease in log-distance.
        if (goal) {
          const t = reduce ? 1 : 1 - Math.exp(-dt / 0.085);
          const lg = Math.log(goal.dist), ld = Math.log(orbit.dist);
          const doneD = Math.abs(lg - ld) < 0.003;
          orbit.dist = doneD ? goal.dist : Math.exp(ld + (lg - ld) * t);
          let fin = doneD;
          if (goal.anchor) orbit.target.copy(goal.C).addScaledVector(goal.anchor, -orbit.dist);
          else if (goal.target) {
            if (orbit.target.distanceTo(goal.target) < 0.02) orbit.target.copy(goal.target); else { orbit.target.lerp(goal.target, t); fin = false; }
          }
          if (goal.yaw !== undefined) {
            const dy = yawDiff(orbit.yaw, goal.yaw), dp = goal.pitch - orbit.pitch;
            if (Math.abs(dy) < 0.002 && Math.abs(dp) < 0.002) { orbit.yaw = goal.yaw; orbit.pitch = goal.pitch; } else { orbit.yaw += dy * t; orbit.pitch += dp * t; fin = false; }
          }
          if (fin) goal = null; else more = true;
          renderDirty = true;
        }
        for (let i = 0; i < N; i++) {
          if (!homing[i]) continue;
          const d = _d.subVectors(home[i], pos[i]);
          if (d.length() < 0.05) { pos[i].copy(home[i]); homing[i] = false; } else { pos[i].addScaledVector(d, 0.14); more = true; }
          renderDirty = true;
        }
        if (!renderDirty && !more) { lastTs = 0; return; }
        updateScene();
        // No auto-rotate: the graph opens the same way every time and stays where you put it.
        place();
        const nb = focus >= 0 ? adj[focus] : null;
        camera.updateMatrixWorld();
        const W3 = wrap.clientWidth || 800, H3 = wrap.clientHeight || 600;
        const toPx = (v) => { tmpV.copy(v).project(camera); return tmpV.z > 1 ? null : [(tmpV.x + 1) / 2 * W3, (1 - tmpV.y) / 2 * H3]; };
        const placed = [];   // screen boxes of names already claimed: a lower-priority name that would sit on top of one is hidden
        const overlaps = (b) => placed.some((q) => b[0] < q[2] && b[2] > q[0] && b[1] < q[3] && b[3] > q[1]);
        // Folder names first: they stay visible at every distance (they grow when far away), and note names make room for them.
        for (const sp of clusterByCount) {
          const d = camera.position.distanceTo(sp.position);
          const natural = 0.67 * 7.5 * pxPerUnit(d);
          const f = natural < FOLDER_MIN ? FOLDER_MIN / natural : natural > FOLDER_MAX ? FOLDER_MAX / natural : 1;
          sp.scale.set(sp.userData.aspect * 7.5 * f, 7.5 * f, 1);
          sp.position.y += 3 * (f - 1) * 0.5;
          // Two folder names on top of each other: the smaller folder's name moves up a little.
          const hw = sp.scale.x * pxPerUnit(d) * 0.45, hh = sp.scale.y * pxPerUnit(d) * 0.35;
          const y0 = sp.position.y;
          for (let t = 0; t < 6; t++) {
            sp.position.y = y0 + t * sp.scale.y * 0.9;
            const c = toPx(sp.position);
            if (!c) break;
            const b = [c[0] - hw, c[1] - hh, c[0] + hw, c[1] + hh];
            if (!overlaps(b) || t === 5) { placed.push(b); break; }
          }
        }
        // Note names: size follows the distance (small when far, never huge when close); the most linked notes claim their space first.
        const cand = [];
        for (let i = 0; i < N; i++) {
          const m = nodeMeshes[i], sp = m.userData.sprite;
          const d = camera.position.distanceTo(m.position);
          const isF = i === focus, isNb = !!nb && nb.has(i);
          const natural = 0.67 * 5.4 * m.scale.x * pxPerUnit(d);
          const f = natural > NOTE_MAX ? NOTE_MAX / natural : natural < 10 ? Math.min(1.7, 10 / natural) : 1;
          sp.scale.set(sp.userData.aspect * 5.4 * f, 5.4 * f, 1);
          sp.position.y = -(m.userData.size + 0.3 + 2.7 * f);
          let la = Math.max(0, Math.min(1, (natural * f - 5) / 4));
          if (nb) la = isF || isNb ? Math.max(la, 0.9) : Math.min(la, 0.15);
          const pri = isF ? 1e6 : isNb ? 1e5 : i === curIdx ? 5e4 : m.userData.size * 100 - d * 0.01;
          cand.push({ i, la, pri, always: isF || isNb, f, d });
        }
        cand.sort((a, b) => b.pri - a.pri);
        for (const c of cand) {
          const m = nodeMeshes[c.i], sp = m.userData.sprite;
          if (c.la > 0.05 && !c.always) {
            const w = sp.scale.x * m.scale.x * pxPerUnit(c.d) * 0.9, h = sp.scale.y * m.scale.y * pxPerUnit(c.d) * 0.62;
            const q = toPx(tmpV2.copy(m.position).addScaledVector(sp.position, m.scale.x));
            if (!q) c.la = 0;
            else {
              const b = [q[0] - w / 2, q[1] - h / 2, q[0] + w / 2, q[1] + h / 2];
              if (overlaps(b)) c.la = 0; else placed.push(b);
            }
          }
          if (Math.abs(c.la - sp.material.opacity) > 0.01) { sp.material.opacity += (c.la - sp.material.opacity) * 0.3; more = true; } else sp.material.opacity = c.la;
          sp.visible = sp.material.opacity > 0.03;
          const mo = nb && !c.always ? 0.18 : 1;
          if (m.material.opacity !== mo) m.material.opacity = mo;
        }
        if (focus >= 0) {
          let k = 0;
          for (const j of adj[focus]) { hiArr.set([pos[focus].x, pos[focus].y, pos[focus].z, pos[j].x, pos[j].y, pos[j].z], k * 6); k++; }
          hiGeo.attributes.position.needsUpdate = true; hiGeo.setDrawRange(0, k * 2);
        }
        if (ring) { ring.position.copy(pos[curIdx]); const rs = (nodeMeshes[curIdx].userData.size + 1.6) * nodeMeshes[curIdx].userData.s * 2; ring.scale.set(rs, rs, 1); }
        ui.setLevel((fitDist / orbit.dist) * 100);
        renderer.render(scene, camera);
        renderDirty = false;
        if (more) state.raf = requestAnimationFrame(loop); else lastTs = 0;
      }
      kick();

      state.api = {
        zoom(f) { api.zoom(f); },
        fit() { api.fit(); },
        reset() { api.fit(); },
        getZoom() { return fitDist / orbit.dist; },
        refreshColors() { lineMat.color.set(cssVar('--muted', '#777777')); kick(); },
        destroy() {
          state.destroyed = true;
          cancelAnimationFrame(state.raf);
          clearTimeout(holdTimer);
          ro.disconnect();
          stopKeys(); ui.destroy(); hintUi.destroy();
          renderer.dispose();
          wrap.remove();
        },
      };
    }

    return {
      zoom(f) { if (state.api) state.api.zoom(f); },
      zoomIn() { if (state.api) state.api.zoom(1.5); },
      zoomOut() { if (state.api) state.api.zoom(1 / 1.5); },
      reset() { if (state.api) state.api.reset(); },
      fit() { if (state.api) state.api.fit(); },
      getZoom() { return state.api ? state.api.getZoom() : 1; },
      refreshColors() { if (state.api) state.api.refreshColors(); },
      destroy() { state.destroyed = true; if (state.api) state.api.destroy(); else wrap.remove(); },
    };
  }
  window.Graph3D = { mount };
})();
