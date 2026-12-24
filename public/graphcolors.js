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
  // Color key in the corner: one button per area that exists, with the note count. ui() makes it interactive (tap = show/hide, double-tap = only this one).
  function legend(host, paths) {
    const seen = new Map();
    for (const p of paths) { const a = area(p); if (!seen.has(a.key)) seen.set(a.key, { ...a, count: 0 }); seen.get(a.key).count++; }
    const rank = (k) => { const i = ORDER.indexOf(k); return i < 0 ? 99 : i; };
    const items = [...seen.values()].sort((x, y) => rank(x.key) - rank(y.key));
    const el = document.createElement('div');
    el.className = 'graph-legend';
    for (const a of items) {
      // Built with the DOM (not an inline style attribute), because the site's security policy blocks inline styles.
      const item = document.createElement('button'); item.type = 'button'; item.className = 'graph-legend-item';
      item.dataset.key = a.key; item.setAttribute('aria-pressed', 'true'); item.setAttribute('aria-label', a.label + ', ' + a.count + ' notes');
      const dot = document.createElement('i'); dot.style.setProperty('--c', a.hex);
      const nm = document.createElement('span'); nm.className = 'nm'; nm.textContent = a.label;
      const ct = document.createElement('span'); ct.className = 'ct'; ct.textContent = String(a.count);
      item.append(dot, nm, ct);
      el.appendChild(item);
    }
    host.appendChild(el);
    return el;
  }
  // ---------- shared navigation helpers for the 2D and 3D graph ----------
  // Free space around the map (on a wide graph the toolbar sits on top, so the top is kept free too): on a phone/tablet the bottom nav (max-width 899px in app.css), the hint line and the toolbar sit at the bottom, the one-row legend at the top.
  const pads = (w) => ({ left: w >= 700 ? 160 : 0, top: w < 700 ? 66 : w >= 900 ? 100 : 30, bottom: w >= 900 ? 30 : window.innerWidth < 900 ? (w < 700 ? 196 : 176) : 130, nav: window.innerWidth < 900 });
  // Screen areas covered by the controls (legend, toolbar, hint, selected-note card), in the host's own pixels, so the graph keeps names out from under them.
  const reservedCache = new WeakMap();
  function reserved(host) {
    const now = performance.now(), c = reservedCache.get(host);
    if (c && now - c.t < 250) return c.r;
    const hr = host.getBoundingClientRect(), out = [];
    for (const e of host.querySelectorAll('.graph-legend, .gx-bar, .gx-hint, .gx-card.on')) {
      const r = e.getBoundingClientRect();
      if (r.width > 0 && r.height > 0) out.push({ x0: r.left - hr.left - 4, y0: r.top - hr.top - 4, x1: r.right - hr.left + 4, y1: r.bottom - hr.top + 4 });
    }
    reservedCache.set(host, { t: now, r: out });
    return out;
  }
  const isTouch = () => matchMedia('(pointer: coarse)').matches || 'ontouchstart' in window;

  // Old API kept so older graph files keep working: the controls and the hint line now come from ui() (the toolbar), so these do nothing.
  const controls = () => ({ setLevel() {}, destroy() {} });
  const hint = () => ({ destroy() {} });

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

  // =====================================================================================
  // Control layer around the canvas (toolbar, filter, search, selected-note card, help). Works for Graph and Graph3D.
  // ui(host, g, o) -> { update(state), destroy() }.  g = the object returned by mount().  Every graph method is called defensively.
  // o: { nodes, edges, current, label(p), onOpen(p), is3d, onToggle3d() }
  // =====================================================================================
  const NS = 'http://www.w3.org/2000/svg';
  const IC = {
    fit: ['M8 3H5a2 2 0 0 0-2 2v3', 'M21 8V5a2 2 0 0 0-2-2h-3', 'M3 16v3a2 2 0 0 0 2 2h3', 'M16 21h3a2 2 0 0 0 2-2v-3'],
    plus: ['M5 12h14', 'M12 5v14'], minus: ['M5 12h14'],
    search: ['m21 21-4.34-4.34', 'c:11,11,8'],
    filter: ['M22 3H2l8 9.46V19l4 2v-8.54z'],
    home: ['M15 21v-8a1 1 0 0 0-1-1h-4a1 1 0 0 0-1 1v8', 'M3 10a2 2 0 0 1 .709-1.528l7-6a2 2 0 0 1 2.582 0l7 6A2 2 0 0 1 21 10v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z'],
    random: ['M2 18h1.4c1.3 0 2.5-.6 3.3-1.7l6.1-8.6c.7-1.1 2-1.7 3.3-1.7H22', 'm18 2 4 4-4 4', 'M2 6h1.9c1.5 0 2.9.9 3.6 2.2', 'M22 18h-5.9c-1.3 0-2.6-.7-3.3-1.8l-.5-.8', 'm18 14 4 4-4 4'],
    tag: ['M12.586 2.586A2 2 0 0 0 11.172 2H4a2 2 0 0 0-2 2v7.172a2 2 0 0 0 .586 1.414l8.704 8.704a2.426 2.426 0 0 0 3.42 0l6.58-6.58a2.426 2.426 0 0 0 0-3.42z', 'c:7.5,7.5,.6'],
    link: ['M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71', 'M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71'],
    cube: ['M21 8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16Z', 'M3.3 7 12 12l8.7-5', 'M12 22V12'],
    play: ['M6 3l14 9-14 9z'], pause: ['M14 4h4v16h-4z', 'M6 4h4v16H6z'],
    full: ['M15 3h6v6', 'M9 21H3v-6', 'M21 3l-7 7', 'M3 21l7-7'], unfull: ['M4 14h6v6', 'M20 10h-6V4', 'M14 10l7-7', 'M3 21l7-7'],
    download: ['M12 15V3', 'M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4', 'm7 10 5 5 5-5'],
    help: ['c:12,12,10', 'M9.09 9a3 3 0 0 1 5.83 1c0 2-3 3-3 3', 'M12 17h.01'],
    sliders: ['M4 21v-7', 'M4 10V3', 'M12 21v-9', 'M12 8V3', 'M20 21v-5', 'M20 12V3', 'M2 14h4', 'M10 8h4', 'M18 16h4'],
    more: ['c:12,12,1', 'c:19,12,1', 'c:5,12,1'],
    x: ['M18 6 6 18', 'm6 6 12 12'], down: ['m6 9 6 6 6-6'],
    open: ['M7 7h10v10', 'M7 17 17 7'],
    focus: ['c:12,12,3', 'M12 2v4', 'M12 18v4', 'M2 12h4', 'M18 12h4'],
    share: ['c:18,5,3', 'c:6,12,3', 'c:18,19,3', 'm8.59 13.51 6.83 3.98', 'm15.41 6.51-6.82 3.98'],
  };
  function icon(name) {
    const s = document.createElementNS(NS, 'svg');
    s.setAttribute('viewBox', '0 0 24 24'); s.setAttribute('class', 'gx-ic'); s.setAttribute('aria-hidden', 'true');
    for (const d of IC[name] || []) {
      let n;
      if (d.startsWith('c:')) { const [cx, cy, r] = d.slice(2).split(','); n = document.createElementNS(NS, 'circle'); n.setAttribute('cx', cx); n.setAttribute('cy', cy); n.setAttribute('r', r); }
      else { n = document.createElementNS(NS, 'path'); n.setAttribute('d', d); }
      s.appendChild(n);
    }
    return s;
  }
  const h = (tag, cls, kids, attrs) => {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (attrs) for (const k in attrs) e.setAttribute(k, attrs[k]);
    for (const k of kids || []) if (k != null) e.append(k);
    return e;
  };
  const prettyName = (n) => n.replace(/^\d+[_\-\s]+/, '').replace(/^_+/, '').replace(/_+/g, ' ').replace(/^./, (c) => c.toUpperCase());
  const LABEL_MODES = ['auto', 'all', 'folders', 'none'];
  const LABEL_NAMES = { auto: 'Auto', all: 'All', folders: 'Folders', none: 'None' };
  const PREF_KEY = 'brain.graphui';
  const loadPrefs = () => { try { return JSON.parse(localStorage.getItem(PREF_KEY)) || {}; } catch (e) { return {}; } };
  const savePrefs = (p) => { try { localStorage.setItem(PREF_KEY, JSON.stringify(p)); } catch (e) { /* private mode */ } };
  let prev3d = null;   // last mode we showed, so the 2D/3D switch can animate across the re-render

  function ui(host, g, o) {
    o = o || {};
    const has = (m) => !!g && typeof g[m] === 'function';
    const call = (m, ...a) => { if (!has(m)) return undefined; try { return g[m](...a); } catch (e) { console.warn('graph.' + m, e); } };
    const is3d = !!o.is3d, touch = isTouch();
    const prefs = Object.assign({ labels: 'auto', links: true, filter: null, collapsed: false }, loadPrefs());
    const nodes = o.nodes || [], edges = o.edges || [];
    const labelOf = (p) => (o.label ? o.label(p) : p.replace(/\.md$/, '').split('/').pop());

    // ---- data: areas with counts, neighbours ----
    const areas = new Map();
    for (const n of nodes) { const a = area(n.p); if (!areas.has(a.key)) areas.set(a.key, { ...a, count: 0 }); areas.get(a.key).count++; }
    const rank = (k) => { const i = ORDER.indexOf(k); return i < 0 ? 99 : i; };
    const areaList = [...areas.values()].sort((x, y) => rank(x.key) - rank(y.key));
    const keys = areaList.map((a) => a.key);
    const nb = new Map();
    for (const [a, b] of edges) { (nb.get(a) || nb.set(a, new Set()).get(a)).add(b); (nb.get(b) || nb.set(b, new Set()).get(b)).add(a); }

    let st = { zoomPercent: 100 }, labelMode = LABEL_MODES.includes(prefs.labels) ? prefs.labels : 'auto', links = prefs.links !== false, filter = Array.isArray(prefs.filter) ? prefs.filter.filter((k) => keys.includes(k)) : null;
    if (filter && (!filter.length || filter.length >= keys.length)) filter = null;
    let query = '', selected = null, dismissed = null, showConn = false, openPop = '';
    const timers = [];
    const save = () => savePrefs({ labels: labelMode, links, filter, collapsed: prefs.collapsed });

    // ---- elements ----
    const reg = [];   // [button, needsMethod|null, onlyWhen()]
    function btn(ic, label, fn, o2) {
      o2 = o2 || {};
      const b = h('button', 'gx-btn' + (o2.cls ? ' ' + o2.cls : ''), [icon(ic), h('span', 'gx-txt', [o2.text || label])], { type: 'button', 'aria-label': label, title: label });
      b.addEventListener('click', (e) => { e.stopPropagation(); fn(b, e); if (o2.close && openPop === 'more') closePop(); });
      if (o2.need || o2.when) reg.push([b, o2.need, o2.when]);
      return b;
    }
    const pctBtn = h('button', 'gx-btn gx-pct', ['100%'], { type: 'button', 'aria-label': 'Zoom level, choose a zoom', title: 'Zoom level', 'aria-haspopup': 'true', 'aria-expanded': 'false' });
    const fitBtn = btn('fit', 'Fit all', () => { has('fit') ? call('fit') : has('reset') ? call('reset') : call('zoomTo', 100, true); });
    const zOut = btn('minus', 'Zoom out', () => { has('zoomOut') ? call('zoomOut') : call('zoom', 1 / 1.5); });
    const zIn = btn('plus', 'Zoom in', () => { has('zoomIn') ? call('zoomIn') : call('zoom', 1.5); });
    const searchBtn = btn('search', 'Search in graph', () => togglePop('search'), { need: 'setSearch', cls: 'gx-hasdot' });
    searchBtn.setAttribute('aria-haspopup', 'true'); searchBtn.setAttribute('aria-expanded', 'false');
    const filterBtn = btn('filter', 'Filter areas', () => togglePop('filter'), { need: 'setAreaFilter', cls: 'gx-hasdot' });
    filterBtn.setAttribute('aria-haspopup', 'true'); filterBtn.setAttribute('aria-expanded', 'false');
    const homeBtn = btn('home', 'Go to current note', () => { closePop(); has('goHome') ? call('goHome') : (o.current && call('focusNode', o.current)); }, { when: () => has('goHome') || (o.current && has('focusNode')), text: 'Home', close: true });
    const randBtn = btn('random', 'Random note', () => {
      closePop();
      if (has('randomNote')) return call('randomNote');
      if (has('focusNode') && nodes.length) call('focusNode', nodes[Math.floor(Math.random() * nodes.length)].p);
    }, { when: () => has('randomNote') || has('focusNode'), text: 'Random', close: true });
    const labelsBtn = btn('tag', 'Labels', () => {
      labelMode = LABEL_MODES[(LABEL_MODES.indexOf(labelMode) + 1) % LABEL_MODES.length];
      call('setLabelMode', labelMode); save(); paint(); toast('Labels: ' + LABEL_NAMES[labelMode]);
    }, { need: 'setLabelMode', text: 'Labels' });
    const linksBtn = btn('link', 'Links', () => { links = !links; call('setLinksVisible', links); save(); paint(); toast(links ? 'Links shown' : 'Links hidden'); }, { need: 'setLinksVisible', text: 'Links' });
    const viewBtn = btn('cube', 'View angle', () => togglePop('view'), { need: 'setView', when: () => is3d, text: 'View' });
    viewBtn.setAttribute('aria-haspopup', 'true'); viewBtn.setAttribute('aria-expanded', 'false');
    const tourBtn = btn('play', 'Start tour', () => { st.autoTour ? call('stopTour') : call('startTour'); if (!has('getState')) { st.autoTour = !st.autoTour; paint(); } }, { need: 'startTour', when: () => is3d, text: 'Tour', close: true });
    // 2D/3D switch with a sliding thumb
    const thumb = h('span', 'gx-thumb');
    const modeBtn = h('button', 'gx-btn gx-mode', [thumb, h('span', 'gx-m2', ['2D']), h('span', 'gx-m3', ['3D'])], { type: 'button', 'aria-label': 'Switch between 2D and 3D', title: '2D / 3D' });
    modeBtn.addEventListener('click', (e) => { e.stopPropagation(); closePop(); o.onToggle3d && o.onToggle3d(); });
    const fsOK = !!(host.requestFullscreen || host.webkitRequestFullscreen);
    const fsBtn = btn('full', 'Fullscreen', () => {
      const fs = document.fullscreenElement || document.webkitFullscreenElement;
      const denied = () => toast('Fullscreen is not available here');
      try {
        const r = fs ? (document.exitFullscreen || document.webkitExitFullscreen).call(document) : (host.requestFullscreen || host.webkitRequestFullscreen).call(host);
        if (r && r.catch) r.catch(denied);
      } catch (e) { denied(); }
    }, { when: () => fsOK, text: 'Fullscreen', close: true });
    const expBtn = btn('download', 'Export as PNG', () => { closePop(); call('exportPng'); }, { need: 'exportPng', text: 'Export', close: true });
    const helpBtn = btn('help', 'Keyboard shortcuts and help', () => toggleHelp(true), { text: 'Help' });
    const toggleBtn = btn('sliders', 'Show or hide the toolbar', () => { prefs.collapsed = !prefs.collapsed; closePop(); save(); paint(); }, { cls: 'gx-toggle' });
    toggleBtn.setAttribute('aria-expanded', 'true');
    const hideBtn = btn('down', 'Hide toolbar', () => { prefs.collapsed = true; closePop(); save(); paint(); }, { cls: 'gx-hide', text: 'Hide' });
    const moreBtn = btn('more', 'More tools', () => togglePop('more'), { cls: 'gx-more' });
    moreBtn.setAttribute('aria-haspopup', 'true'); moreBtn.setAttribute('aria-expanded', 'false');
    pctBtn.addEventListener('click', (e) => { e.stopPropagation(); togglePop('zoom'); });

    const extra = h('div', 'gx-extra gx-pop-more', [homeBtn, randBtn, labelsBtn, linksBtn, viewBtn, tourBtn, modeBtn, fsBtn, expBtn, helpBtn, hideBtn], { 'data-pop': 'more', role: 'group', 'aria-label': 'More tools' });
    const body = h('div', 'gx-body', [
      h('div', 'gx-grp gx-main', [fitBtn, zOut, pctBtn, zIn], { role: 'group', 'aria-label': 'Zoom' }),
      h('div', 'gx-grp gx-find', [searchBtn, filterBtn], { role: 'group', 'aria-label': 'Find' }),
      moreBtn, extra,
    ]);
    const bar = h('div', 'gx-bar', [toggleBtn, body], { role: 'toolbar', 'aria-label': 'Graph tools' });

    // popovers
    const zoomPop = h('div', 'gx-pop gx-zoompop', [], { 'data-pop': 'zoom', role: 'menu', 'aria-label': 'Zoom level' });
    for (const v of [25, 50, 100, 200, 400]) {
      const b = h('button', 'gx-item', [v + '%'], { type: 'button', role: 'menuitem' });
      b.addEventListener('click', () => { closePop(); has('zoomTo') ? call('zoomTo', v, true) : call('zoom', v / Math.max(1, st.zoomPercent || 100)); });
      zoomPop.append(b);
    }
    const custom = h('input', 'gx-input gx-custom', [], { type: 'number', inputmode: 'numeric', min: '5', max: '2000', placeholder: 'Custom %', 'aria-label': 'Custom zoom percent' });
    custom.addEventListener('keydown', (e) => { if (e.key === 'Enter') { const v = parseFloat(custom.value); if (v > 0) { call('zoomTo', Math.min(2000, Math.max(5, v)), true); custom.value = ''; closePop(); } } e.stopPropagation(); });
    zoomPop.append(custom);

    const searchIn = h('input', 'gx-input', [], { type: 'search', placeholder: 'Search notes in the graph', 'aria-label': 'Search notes in the graph', enterkeyhint: 'search', autocomplete: 'off', spellcheck: 'false' });
    const searchClear = h('button', 'gx-clear', [icon('x')], { type: 'button', 'aria-label': 'Clear search', title: 'Clear search' });
    const searchInfo = h('div', 'gx-info', ['Type to dim everything else']);
    const searchPop = h('div', 'gx-pop gx-searchpop', [h('div', 'gx-row', [icon('search'), searchIn, searchClear]), searchInfo], { 'data-pop': 'search', role: 'search' });
    const matches = () => { const q = query.toLowerCase(); return q ? nodes.filter((n) => (labelOf(n.p) + ' ' + n.p).toLowerCase().includes(q)).map((n) => n.p) : []; };
    function setQuery(v) {
      query = v.trim(); call('setSearch', query);
      const m = matches();
      searchInfo.textContent = !query ? 'Type to dim everything else' : m.length ? m.length + (m.length === 1 ? ' match · Enter to fly there' : ' matches · Enter to fly to the first') : 'No notes match';
      searchPop.classList.toggle('none', !!query && !m.length);
      searchClear.hidden = !v; paint();
    }
    searchIn.addEventListener('input', () => setQuery(searchIn.value));
    searchIn.addEventListener('keydown', (e) => { e.stopPropagation(); if (e.key === 'Enter') { const m = matches(); if (m.length) { call('focusNode', m[0]); closePop(); searchIn.blur(); } } else if (e.key === 'Escape') { if (searchIn.value) { searchIn.value = ''; setQuery(''); } else closePop(); } });
    searchClear.addEventListener('click', () => { searchIn.value = ''; setQuery(''); searchIn.focus(); });
    searchClear.hidden = true;

    const filterPop = h('div', 'gx-pop gx-filterpop', [], { 'data-pop': 'filter', role: 'group', 'aria-label': 'Areas to show' });
    const chipWrap = h('div', 'gx-chips');
    const chips = new Map();
    for (const a of areaList) {
      const c = h('button', 'gx-chip', [h('i'), h('span', 'gx-cn', [a.label]), h('span', 'gx-cc', [String(a.count)])], { type: 'button', 'aria-pressed': 'true', 'data-key': a.key });
      c.firstChild.style.setProperty('--c', a.hex); c.style.setProperty('--c', a.hex);
      c.addEventListener('click', () => toggleArea(a.key));
      chips.set(a.key, c); chipWrap.append(c);
    }
    const curKey = () => { const p = selected || o.current; return p ? area(p).key : null; };
    const allBtn = h('button', 'gx-item', ['All'], { type: 'button' });
    const onlyBtn = h('button', 'gx-item', ['Only this area'], { type: 'button' });
    allBtn.addEventListener('click', () => { filter = null; applyFilter(); });
    onlyBtn.addEventListener('click', () => { const k = curKey(); if (k != null) { filter = [k]; applyFilter(); } });
    filterPop.append(chipWrap, h('div', 'gx-acts', [allBtn, onlyBtn]));

    const viewPop = h('div', 'gx-pop gx-viewpop', [], { 'data-pop': 'view', role: 'menu', 'aria-label': 'View angle' });
    for (const [v, t] of [['front', 'Front'], ['top', 'Top'], ['side', 'Side'], ['iso', 'Iso']]) {
      const b = h('button', 'gx-item', [t], { type: 'button', role: 'menuitem' });
      b.addEventListener('click', () => { closePop(); call('setView', v); });
      viewPop.append(b);
    }
    const dock = h('div', 'gx-dock', [bar, zoomPop, searchPop, filterPop, viewPop]);

    // selected-note card
    const cTitle = h('div', 'gx-ctitle'), cCrumb = h('div', 'gx-ccrumb'), cMeta = h('div', 'gx-cmeta');
    const cClose = h('button', 'gx-cx', [icon('x')], { type: 'button', 'aria-label': 'Close note card', title: 'Close' });
    const cOpen = h('button', 'gx-cbtn primary', [icon('open'), 'Open'], { type: 'button' });
    const cFocus = h('button', 'gx-cbtn', [icon('focus'), 'Focus'], { type: 'button' });
    const cConn = h('button', 'gx-cbtn', [icon('share'), 'Connections'], { type: 'button', 'aria-expanded': 'false' });
    const cList = h('div', 'gx-clist');
    const card = h('div', 'gx-card', [h('div', 'gx-chead', [h('i', 'gx-cdot'), h('div', 'gx-ctext', [cTitle, cCrumb]), cClose]), cMeta, h('div', 'gx-cacts', [cOpen, cFocus, cConn]), cList], { role: 'region', 'aria-label': 'Selected note', 'aria-hidden': 'true' });
    const grip = h('div', 'gx-grip'); card.prepend(grip);
    function fillCard() {
      const p = selected;
      if (!p) return;
      const a = area(p), parts = p.split('/'), dirs = parts.slice(0, -1).map((s, i) => (i === 0 ? prettyName(s) : s));
      card.style.setProperty('--c', a.hex);
      cTitle.textContent = labelOf(p).replace(/^.* · /, '');
      cCrumb.textContent = dirs.length ? dirs.join(' › ') : 'Start';
      const n = nb.get(p) ? nb.get(p).size : 0;
      cMeta.textContent = n + (n === 1 ? ' link' : ' links');
      cConn.disabled = !n; cList.replaceChildren();
      for (const q of [...(nb.get(p) || [])].slice(0, 24)) {
        const c = h('button', 'gx-nchip', [h('i'), labelOf(q).replace(/^.* · /, '')], { type: 'button', title: q });
        c.firstChild.style.setProperty('--c', area(q).hex);
        c.addEventListener('click', () => call('focusNode', q));
        cList.append(c);
      }
    }
    cOpen.addEventListener('click', () => selected && o.onOpen && o.onOpen(selected));
    cFocus.addEventListener('click', () => selected && call('focusNode', selected));
    cConn.addEventListener('click', () => { showConn = !showConn; paint(); });
    function dismissCard() { dismissed = selected; paint(); }
    cClose.addEventListener('click', dismissCard);
    let sw = null;
    card.addEventListener('pointerdown', (e) => { if (e.target.closest('button')) return; sw = { y: e.clientY, id: e.pointerId }; });
    card.addEventListener('pointermove', (e) => { if (sw && e.pointerId === sw.id) { const dy = Math.max(0, e.clientY - sw.y); card.style.setProperty('--dy', dy + 'px'); card.classList.add('drag'); } });
    const swEnd = (e) => { if (!sw) return; const dy = e.clientY - sw.y; sw = null; card.classList.remove('drag'); card.style.removeProperty('--dy'); if (dy > 56) dismissCard(); };
    card.addEventListener('pointerup', swEnd); card.addEventListener('pointercancel', () => { sw = null; card.classList.remove('drag'); card.style.removeProperty('--dy'); });

    const hint = h('div', 'gx-hint');
    const toastEl = h('div', 'gx-toast', [], { role: 'status', 'aria-live': 'polite' });
    // keyboard / gesture help
    const helpBack = h('div', 'gx-helpback');
    const helpClose = h('button', 'gx-cx', [icon('x')], { type: 'button', 'aria-label': 'Close help' });
    const KEYS = [
      ['Move around', [['+  \u2212', 'Zoom in / out'], ['0  or  F', 'Fit everything'], ['\u2190 \u2191 \u2192 \u2193', 'Move the view'], ['Shift + arrows', 'Rotate (3D)']]],
      ['Find', [['S', 'Search in the graph'], ['H', 'Go to the current note'], ['R', 'Random note'], ['A', 'Filter areas']]],
      ['Display', [['L', 'Labels: auto / all / folders / none'], ['K', 'Links on / off'], ['3', 'Switch 2D / 3D'], ['V', 'Cycle view angle (3D)'], ['T', 'Tour (3D)'], ['M', 'Fullscreen'], ['E', 'Export PNG']]],
      ['Other', [['?', 'This help'], ['Esc', 'Close menus and cards']]],
    ];
    const helpBox = h('div', 'gx-help', [h('div', 'gx-hhead', [h('strong', null, ['Graph help']), helpClose])], { role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Graph help', tabindex: '-1' });
    for (const [t, rows] of KEYS) {
      const dl = h('dl', 'gx-keys', [h('h3', null, [t])]);
      for (const [k, d] of rows) dl.append(h('div', 'gx-krow', [h('dt', null, [...k.split('  ').map((x) => (x.trim() === 'or' ? document.createTextNode('or') : h('kbd', null, [x.trim()])))]), h('dd', null, [d])]));
      helpBox.append(dl);
    }
    helpBox.append(h('p', 'gx-gest', [touch ? (is3d ? 'Touch: drag to rotate, pinch to zoom, two fingers to move, double-tap to zoom in, tap a note to select it.' : 'Touch: drag to move, pinch to zoom, double-tap to zoom in, tap a note to select it.') : (is3d ? 'Mouse: drag to rotate, right-drag to move, scroll to zoom, double-click to zoom in, click a note to select it.' : 'Mouse: drag to move, scroll to zoom, double-click to zoom in, click a note to select it.')]));
    helpBack.append(helpBox); helpBack.hidden = true;
    helpClose.addEventListener('click', () => toggleHelp(false));
    helpBack.addEventListener('pointerdown', (e) => { if (e.target === helpBack) toggleHelp(false); });
    function toggleHelp(on) {
      helpBack.hidden = !on; helpBack.classList.toggle('on', on);
      if (on) { closePop(); helpBox.focus(); } else if (document.activeElement && helpBox.contains(document.activeElement)) helpBtn.focus && helpBtn.focus();
    }

    const root = h('div', 'gx-root', [hint, card, dock, toastEl, helpBack]);
    host.appendChild(root);

    // ---- legend (the graph built it with legend(); build it ourselves if it did not) ----
    let leg = host.querySelector('.graph-legend');
    if (!leg) leg = legend(host, nodes.map((n) => n.p));
    const legTip = h('span', 'gx-ltip'); leg.append(legTip);
    leg.setAttribute('role', 'group'); leg.setAttribute('aria-label', 'Jump to an area');
    const jumpAll = h('button', 'graph-legend-item gx-all'); jumpAll.type = 'button'; jumpAll.dataset.all = '1'; jumpAll.setAttribute('aria-label', 'Show everything');
    const allNm = h('span', 'nm'); allNm.textContent = 'All'; jumpAll.append(allNm); leg.prepend(jumpAll);
    let here = null;
    // On a phone the row of areas scrolls sideways: fade the edge that hides more, and bring the chosen area into view.
    const fades = () => { leg.classList.toggle('fade-l', leg.scrollLeft > 4); leg.classList.toggle('fade-r', leg.scrollLeft + leg.clientWidth < leg.scrollWidth - 4); };
    leg.addEventListener('scroll', fades, { passive: true });
    const legRo = new ResizeObserver(fades); legRo.observe(leg);
    const markHere = () => {
      let on = null;
      for (const x of leg.querySelectorAll('.graph-legend-item')) { const is = x.dataset.all ? here === null : x.dataset.key === here; x.classList.toggle('here', is); if (is) on = x; }
      if (on && leg.scrollWidth > leg.clientWidth + 2) {
        const want = on.offsetLeft - (leg.clientWidth - on.offsetWidth) / 2;
        leg.scrollTo({ left: Math.max(0, want), behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
      }
    };
    markHere(); fades();
    leg.addEventListener('click', (e) => {
      const it = e.target.closest('.graph-legend-item'); if (!it) return;
      if (it.dataset.all || it.dataset.key === here) { here = null; call('goHome'); }
      else {
        const k = it.dataset.key;
        if (filter && !filter.includes(k)) { filter = [...filter, k]; applyFilter(); }
        here = k;
        if (k === '') { const n = nodes.find((x) => !x.p.includes('/')); if (n) call('focusNode', n.p); }
        else call('focusFolder', k);
      }
      markHere();
    });

    // ---- behaviour ----
    function toggleArea(k, silent) {
      const cur = new Set(filter || keys);
      cur.has(k) ? cur.delete(k) : cur.add(k);
      filter = cur.size ? [...cur] : null;
      applyFilter();
    }
    function applyFilter() {
      if (filter && (!filter.length || filter.length >= keys.length)) filter = null;
      call('setAreaFilter', filter); save(); paint();
    }
    function setPop(name) {
      openPop = name; dock.dataset.open = name;
      for (const [b, n] of [[pctBtn, 'zoom'], [searchBtn, 'search'], [filterBtn, 'filter'], [viewBtn, 'view'], [moreBtn, 'more']]) b.setAttribute('aria-expanded', String(n === name));
      if (name === 'search') setTimeout(() => searchIn.focus({ preventScroll: true }), 60);
    }
    const togglePop = (n) => setPop(openPop === n ? '' : n);
    const closePop = () => { if (openPop) { setPop(''); if (document.activeElement === searchIn || document.activeElement === custom) document.activeElement.blur(); } };
    let toastT = 0;
    function toast(t) { toastEl.textContent = t; toastEl.classList.add('on'); clearTimeout(toastT); toastT = setTimeout(() => toastEl.classList.remove('on'), 1300); }

    function paint() {
      const collapsed = !!prefs.collapsed;
      root.classList.toggle('collapsed', collapsed);
      toggleBtn.setAttribute('aria-expanded', String(!collapsed));
      body.inert = collapsed;
      for (const [b, need, when] of reg) b.hidden = (need && !has(need)) || (when && !when());
      pctBtn.textContent = Math.round(st.zoomPercent || 100) + '%';
      pctBtn.hidden = !(has('zoomTo') || has('zoom'));
      labelsBtn.setAttribute('aria-label', 'Labels: ' + LABEL_NAMES[labelMode] + ' (tap to change)'); labelsBtn.title = labelsBtn.getAttribute('aria-label');
      labelsBtn.dataset.mode = labelMode; labelsBtn.querySelector('.gx-txt').textContent = 'Labels: ' + LABEL_NAMES[labelMode];
      linksBtn.setAttribute('aria-pressed', String(links)); linksBtn.classList.toggle('off', !links);
      searchBtn.classList.toggle('dot', !!query); filterBtn.classList.toggle('dot', !!filter);
      filterBtn.setAttribute('aria-label', filter ? 'Filter areas (' + filter.length + ' of ' + keys.length + ' shown)' : 'Filter areas');
      const tour = !!st.autoTour;
      tourBtn.replaceChild(icon(tour ? 'pause' : 'play'), tourBtn.firstChild); tourBtn.setAttribute('aria-pressed', String(tour));
      tourBtn.setAttribute('aria-label', tour ? 'Stop tour' : 'Start tour'); tourBtn.title = tourBtn.getAttribute('aria-label');
      const fs = !!(document.fullscreenElement || document.webkitFullscreenElement);
      fsBtn.replaceChild(icon(fs ? 'unfull' : 'full'), fsBtn.firstChild); fsBtn.setAttribute('aria-pressed', String(fs));
      for (const [k, c] of chips) { const on = !filter || filter.includes(k); c.setAttribute('aria-pressed', String(on)); }
      for (const it of leg.querySelectorAll('.graph-legend-item')) { const on = !filter || filter.includes(it.dataset.key); it.setAttribute('aria-pressed', String(on)); it.classList.toggle('off', !on); }
      leg.classList.add('live');
      onlyBtn.disabled = curKey() == null;
      // card
      const show = !!selected && selected !== dismissed;
      if (show && card.dataset.p !== selected) { card.dataset.p = selected; showConn = false; fillCard(); }
      card.classList.toggle('on', show); card.setAttribute('aria-hidden', String(!show)); card.inert = !show;
      cConn.setAttribute('aria-expanded', String(showConn)); card.classList.toggle('conn', showConn && show);
      root.classList.toggle('has-card', show);
      hint.textContent = nodes.length + ' notes \u00b7 ' + edges.length + ' links \u00b7 ' + (is3d ? (touch ? 'drag to rotate \u00b7 pinch to zoom' : 'drag to rotate \u00b7 scroll to zoom') : (touch ? 'drag to move \u00b7 pinch to zoom' : 'drag to move \u00b7 scroll to zoom')) + (touch ? '' : ' \u00b7 ? for help');
    }

    function update(s) {
      if (!s || typeof s !== 'object') return;
      st = Object.assign(st, s);
      if (LABEL_MODES.includes(s.labelMode)) labelMode = s.labelMode;
      if (typeof s.linksVisible === 'boolean') links = s.linksVisible;
      const sel = s.selected && (typeof s.selected === 'string' ? s.selected : s.selected.p || s.selected.path || s.selected.id);
      if ('selected' in s) { selected = sel || null; if (!sel) dismissed = null; else if (sel !== dismissed) dismissed = null; }
      paint();
    }

    // initial state: animate the 2D/3D thumb from the previous mode
    modeBtn.classList.toggle('is3d', prev3d == null ? is3d : prev3d);
    modeBtn.setAttribute('aria-pressed', String(is3d));
    if (prev3d !== null && prev3d !== is3d) requestAnimationFrame(() => requestAnimationFrame(() => modeBtn.classList.toggle('is3d', is3d)));
    prev3d = is3d;

    // re-apply saved choices once the graph exists
    call('setLabelMode', labelMode); call('setLinksVisible', links);
    if (filter) call('setAreaFilter', filter);
    if (has('getState')) { try { update(call('getState')); } catch (e) { /* ignore */ } }
    if (!has('getState') && has('getZoomPercent')) st.zoomPercent = call('getZoomPercent');
    paint();
    // entrance animation
    root.classList.add('enter'); requestAnimationFrame(() => requestAnimationFrame(() => root.classList.remove('enter')));
    // popovers and the zoom % can be out of date if the graph forgets onChange: poll a little
    const poll = setInterval(() => { if (!has('getState')) { if (has('getZoomPercent')) { const z = call('getZoomPercent'); if (z !== st.zoomPercent) { st.zoomPercent = z; paint(); } } } }, 400);

    // ---- document-level: outside click, keys, fullscreen ----
    const onDown = (e) => { if (openPop && !dock.contains(e.target)) closePop(); };
    const onFs = () => paint();
    const onKey = (e) => {
      if (!host.isConnected || e.ctrlKey || e.metaKey || e.altKey) return;
      const t = e.target;
      const typing = t && (/^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName) || t.isContentEditable);
      if (e.key === 'Escape') {
        if (!helpBack.hidden) { toggleHelp(false); e.preventDefault(); e.stopPropagation(); }
        else if (openPop) { const wasSearch = openPop === 'search'; closePop(); e.preventDefault(); e.stopPropagation(); if (wasSearch) searchBtn.focus(); }
        else if (selected && selected !== dismissed && !typing) { dismissCard(); e.preventDefault(); }
        return;
      }
      if (typing || document.querySelector('.modal')) return;
      const k = e.key.length === 1 ? e.key.toLowerCase() : e.key;
      let used = true;
      switch (k) {
        case '?': toggleHelp(helpBack.hidden); break;
        case 's': if (has('setSearch')) { setPop('search'); } else used = false; break;
        case 'a': if (has('setAreaFilter')) togglePop('filter'); else used = false; break;
        case 'h': homeBtn.hidden ? used = false : homeBtn.click(); break;
        case 'r': randBtn.hidden ? used = false : randBtn.click(); break;
        case 'l': labelsBtn.hidden ? used = false : labelsBtn.click(); break;
        case 'k': linksBtn.hidden ? used = false : linksBtn.click(); break;
        case '3': o.onToggle3d ? o.onToggle3d() : used = false; break;
        case 'm': fsBtn.hidden ? used = false : fsBtn.click(); break;
        case 'e': expBtn.hidden ? used = false : expBtn.click(); break;
        case 't': tourBtn.hidden ? used = false : tourBtn.click(); break;
        case 'v': if (is3d && has('setView')) { const order = ['front', 'top', 'side', 'iso']; viewIdx = (viewIdx + 1) % order.length; call('setView', order[viewIdx]); toast('View: ' + order[viewIdx]); } else used = false; break;
        default: used = false;
      }
      if (used) { e.preventDefault(); e.stopPropagation(); }
    };
    let viewIdx = -1;
    document.addEventListener('pointerdown', onDown, true);
    document.addEventListener('keydown', onKey, true);
    document.addEventListener('fullscreenchange', onFs); document.addEventListener('webkitfullscreenchange', onFs);
    return {
      update,
      destroy() {
        clearInterval(poll); clearTimeout(toastT); legRo.disconnect();
        document.removeEventListener('pointerdown', onDown, true); document.removeEventListener('keydown', onKey, true);
        document.removeEventListener('fullscreenchange', onFs); document.removeEventListener('webkitfullscreenchange', onFs);
        if (document.fullscreenElement === host) { try { document.exitFullscreen(); } catch (e) { /* ignore */ } }
        root.remove();
      },
    };
  }

  window.GraphColors = { ui, pads, reserved, area, folderColor, legend, controls, hint, keys, wheelFactor, isTouch };
})();
