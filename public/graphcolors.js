'use strict';
// One fixed color per top-level area, so the colors are the same every time and never depend on what else is in the vault.
// Subfolders of an area get a lighter or darker shade of the same color (also fixed, from the folder name).
(function () {
  const AREAS = {
    '00_System': { label: 'System', hex: '#8b93a7' },
    '01_Personal': { label: 'Personal', hex: '#7aa2f7' },
    '02_Design_Rules': { label: 'Design rules', hex: '#bb9af7' },
    '03_Ideas': { label: 'Ideas', hex: '#e0af68' },
    '04_Projects': { label: 'Projects', hex: '#9ece6a' },
    '05_School': { label: 'School', hex: '#ff9e64' },
    '06_Memories': { label: 'Memories', hex: '#f7768e' },
  };
  const ROOT = { label: 'Start', hex: '#7dcfff' };
  const FALLBACK = ['#73daca', '#c0caf5', '#e5c07b', '#56b6c2'];
  const ORDER = Object.keys(AREAS);
  const hash = (s) => { let h = 5381; for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) >>> 0; return h; };
  const areaKey = (p) => (p.includes('/') ? p.split('/')[0] : '');
  function area(p) {
    const k = areaKey(p);
    if (!k) return { key: '', ...ROOT };
    if (AREAS[k]) return { key: k, ...AREAS[k] };
    return { key: k, label: k.replace(/^\d+_/, '').replace(/_/g, ' '), hex: FALLBACK[hash(k) % FALLBACK.length] };
  }
  function toHsl(hex) {
    const n = parseInt(hex.slice(1), 16);
    const r = ((n >> 16) % 256) / 255, g = ((n >> 8) % 256) / 255, b = (n % 256) / 255;
    const mx = Math.max(r, g, b), mn = Math.min(r, g, b), l = (mx + mn) / 2, d = mx - mn;
    let h = 0, s = 0;
    if (d) {
      s = d / (1 - Math.abs(2 * l - 1));
      h = mx === r ? ((g - b) / d) % 6 : mx === g ? (b - r) / d + 2 : (r - g) / d + 4;
      h = (h * 60 + 360) % 360;
    }
    return [h, s, l];
  }
  // Color of a folder: the area color, shifted a little for each subfolder. A folder directly under the area is the pure area color.
  function folderColor(dir) {
    const a = area(dir ? dir + '/x' : 'x');
    const parts = dir ? dir.split('/') : [];
    if (parts.length <= 1) return a.hex;
    const [h, s, l] = toHsl(a.hex);
    const shift = [0, 0.13, -0.11, 0.07][hash(parts.slice(1).join('/')) % 4];
    const L = Math.max(0.35, Math.min(0.8, l + shift));
    return 'hsl(' + h.toFixed(0) + ', ' + (s * 100).toFixed(0) + '%, ' + (L * 100).toFixed(0) + '%)';
  }
  // Small color key in the corner of the graph: one entry per area that exists.
  function legend(host, paths) {
    const seen = new Map();
    for (const p of paths) { const a = area(p); if (!seen.has(a.key)) seen.set(a.key, a); }
    const rank = (k) => { const i = ORDER.indexOf(k); return i < 0 ? 99 : i; };
    const items = [...seen.values()].sort((x, y) => rank(x.key) - rank(y.key));
    const el = document.createElement('div');
    el.className = 'graph-legend';
    for (const a of items) {
      // Built with the DOM (not an inline style attribute), because the site's security policy blocks inline styles.
      const item = document.createElement('span'); item.className = 'graph-legend-item';
      const dot = document.createElement('i'); dot.style.background = a.hex;
      item.append(dot, document.createTextNode(a.label));
      el.appendChild(item);
    }
    host.appendChild(el);
    return el;
  }
  // ---------- shared navigation helpers for the 2D and 3D graph ----------
  // Free space around the map: on a phone/tablet the bottom nav (max-width 899px in app.css), the hint line and the zoom bar sit at the bottom, and the legend at the top.
  const pads = (w) => ({ top: w < 700 ? 98 : 30, bottom: window.innerWidth < 900 ? (w < 700 ? 178 : 160) : 30, nav: window.innerWidth < 900 });
  const isTouch = () => matchMedia('(pointer: coarse)').matches || 'ontouchstart' in window;
  const css = (el, o) => { Object.assign(el.style, o); return el; };

  // Zoom control pill (bottom right): [-] 100% [+] [Fit]. Built with the DOM API (the site's policy blocks inline style attributes).
  // api: { zoom(f), fit() }. Returns { setLevel(percent), destroy() }.
  function controls(host, api) {
    const bar = document.createElement('div');
    bar.className = 'graph-zoom';
    bar.setAttribute('role', 'group'); bar.setAttribute('aria-label', 'Zoom');
    const small = () => pads(host.clientWidth).nav;
    const btn = (txt, label, fn, wide) => {
      const b = document.createElement('button');
      b.type = 'button'; b.textContent = txt; b.setAttribute('aria-label', label); b.title = label;
      css(b, { font: 'inherit', fontWeight: '600', fontSize: wide ? '13px' : '18px', lineHeight: '1', color: 'var(--text)', background: 'transparent', border: '0', borderRadius: '999px', cursor: 'pointer', padding: wide ? '0 12px' : '0', minWidth: wide ? '0' : '34px', height: '34px', touchAction: 'manipulation' });
      b.addEventListener('click', (e) => { e.stopPropagation(); fn(); });
      b.addEventListener('pointerdown', (e) => e.stopPropagation());
      return b;
    };
    const level = document.createElement('span');
    level.className = 'graph-zoom-level'; level.textContent = '100%';
    css(level, { minWidth: '46px', textAlign: 'center', fontSize: '12px', fontVariantNumeric: 'tabular-nums', color: 'var(--muted)' });
    bar.append(btn('\u2212', 'Zoom out', () => api.zoom(1 / 1.6)), level, btn('+', 'Zoom in', () => api.zoom(1.6)), btn('Fit', 'Fit all', () => api.fit(), true));
    css(bar, { position: 'absolute', right: '12px', zIndex: '3', display: 'flex', alignItems: 'center', gap: '2px', padding: '3px', borderRadius: '999px', background: 'color-mix(in srgb, var(--bg) 88%, transparent)', border: '1px solid var(--line)', boxShadow: '0 2px 10px rgba(0,0,0,.12)', userSelect: 'none', webkitUserSelect: 'none' });
    const place = () => {
      // Sits above the hint line (and above the bottom nav on a phone).
      const s = small();
      bar.style.bottom = s ? 'calc(120px + env(safe-area-inset-bottom))' : '44px';
      bar.querySelectorAll('button').forEach((b) => { b.style.height = s ? '40px' : '34px'; if (!b.textContent || b.textContent.length === 1) b.style.minWidth = s ? '40px' : '34px'; });
    };
    place();
    host.appendChild(bar);
    const ro = new ResizeObserver(place); ro.observe(host);
    return {
      setLevel(pct) { const t = (pct >= 10 ? Math.round(pct) : Math.round(pct * 10) / 10) + '%'; if (level.textContent !== t) level.textContent = t; },
      destroy() { ro.disconnect(); bar.remove(); },
    };
  }

  // The hint line is added by app.js after mount(): replace its tail so it describes the real controls.
  function hint(host, mode) {
    const text = (prefix) => {
      const touch = isTouch();
      const how = mode === '3d'
        ? (touch ? 'drag to rotate, pinch to zoom, two fingers to move, double-tap to zoom in, tap a folder name to fly to it, tap a note to open'
                 : 'drag to rotate, right-drag to move, scroll to zoom, double-click to zoom in, + \u2212 0 keys, click a folder name to fly to it, a note to open')
        : (touch ? 'drag to move, pinch to zoom, double-tap to zoom in, tap a folder name to zoom to it, tap a note to open'
                 : 'drag to move, scroll to zoom, double-click to zoom in, + \u2212 0 keys, click a folder name to zoom to it');
      return prefix + how;
    };
    const fix = () => {
      const h = host.querySelector('.graph-hint');
      if (!h || h.dataset.fixed) return;
      const m = /^(.*? links) · /.exec(h.textContent || '');
      h.textContent = text(m ? m[1] + ' · ' : '');
      h.dataset.fixed = '1';
    };
    fix();
    const mo = new MutationObserver(fix);
    mo.observe(host, { childList: true });
    return { destroy() { mo.disconnect(); } };
  }

  // Keyboard: + / - zoom, 0 (or F) fits everything, arrows move the view, Shift+arrows rotate (3D).
  // k: { zoom(f), fit(), pan(dx, dy), rotate(dx, dy) }. dx/dy are in screen pixels. Returns remove().
  function keys(host, k) {
    const onKey = (e) => {
      if (!host.isConnected || e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey) return;
      const t = e.target;
      if (t && (/^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName) || t.isContentEditable)) return;
      if (document.querySelector('.modal')) return;
      const step = 90;
      switch (e.key) {
        case '+': case '=': k.zoom(1.5); break;
        case '-': case '_': k.zoom(1 / 1.5); break;
        case '0': case 'f': case 'F': k.fit(); break;
        case 'ArrowLeft': e.shiftKey && k.rotate ? k.rotate(-step, 0) : k.pan(step, 0); break;
        case 'ArrowRight': e.shiftKey && k.rotate ? k.rotate(step, 0) : k.pan(-step, 0); break;
        case 'ArrowUp': e.shiftKey && k.rotate ? k.rotate(0, -step) : k.pan(0, step); break;
        case 'ArrowDown': e.shiftKey && k.rotate ? k.rotate(0, step) : k.pan(0, -step); break;
        default: return;
      }
      e.preventDefault();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }

  // Wheel -> zoom factor. Mouse notches, smooth trackpads and pinch (ctrlKey) all feel about the same.
  function wheelFactor(e) {
    let dy = e.deltaY * (e.deltaMode === 1 ? 33 : e.deltaMode === 2 ? 400 : 1);
    dy = Math.max(-300, Math.min(300, dy));
    return Math.exp(-dy * (e.ctrlKey ? 0.012 : 0.0018));
  }

  window.GraphColors = { pads, area, folderColor, legend, controls, hint, keys, wheelFactor, isTouch };
})();
