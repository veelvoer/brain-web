'use strict';
(() => {
  const $ = (s, el = document) => el.querySelector(s);
  const $$ = (s, el = document) => [...el.querySelectorAll(s)];
  const { esc, noExt, encPath } = MD;
  const I = (n, c) => icon(n, c);
  const store = {
    get(k, d) { try { const v = localStorage.getItem('bw.' + k); return v == null ? d : JSON.parse(v); } catch { return d; } },
    set(k, v) { try { localStorage.setItem('bw.' + k, JSON.stringify(v)); } catch { /* ignore */ } },
  };
  const dirname = (p) => (p.includes('/') ? p.slice(0, p.lastIndexOf('/')) : '');
  const basename = (p) => p.slice(p.lastIndexOf('/') + 1);
  const titleOf = (p) => noExt(basename(p));
  const pretty = (n) => n.replace(/^\d+[_\-\s]+/, '').replace(/^_+/, '').replace(/_+/g, ' ').replace(/^./, (c) => c.toUpperCase());
  const isCaptured = (p) => /(^|\/)_captured\//.test(p) && !/readme\.md$/i.test(p);
  const motion = () => parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--motion')) || 0;
  const narrow = () => matchMedia('(max-width: 899px)').matches;
  const ago = (ms) => {
    const s = Math.max(0, (Date.now() - ms) / 1000);
    if (s < 60) return 'just now';
    if (s < 3600) return `${Math.floor(s / 60)} min ago`;
    if (s < 86400) return `${Math.floor(s / 3600)} h ago`;
    if (s < 86400 * 30) return `${Math.floor(s / 86400)} d ago`;
    return new Date(ms).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
  };
  const noteHash = (p, edit, h) => `#/${edit ? 'e' : 'n'}/${encPath(p)}${h ? '?h=' + encodeURIComponent(h) : ''}`;
  const dirHash = (p) => `#/d/${encPath(p)}`;
  Object.assign(window.ICONS, {
    'chevron-left': '<path d="m15 18-6-6 6-6" />',
    'image': '<rect width="18" height="18" x="3" y="3" rx="2" ry="2" /> <circle cx="9" cy="9" r="2" /> <path d="m21 15-3.086-3.086a2 2 0 0 0-2.828 0L6 21" />',
    'book-open': '<path d="M12 7v14" /> <path d="M3 18a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1h5a4 4 0 0 1 4 4 4 4 0 0 1 4-4h5a1 1 0 0 1 1 1v13a1 1 0 0 1-1 1h-6a3 3 0 0 0-3 3 3 3 0 0 0-3-3z" />',
    'arrow-up': '<path d="m5 12 7-7 7 7" /> <path d="M12 19V5" />',
  });
  // The seven areas keep one fixed colour everywhere (tree, cards, search, graph legend); the colour itself lives in CSS via [data-area].
  const areaKey = (p) => { const m = /^(\d\d)_/.exec(String(p).split('/')[0]); return m ? m[1] : ''; };
  const dotFor = (p) => (areaKey(p) ? `<i class="dot" data-area="${areaKey(p)}"></i>` : '<i class="dot"></i>');
  const IMG_RE = /\.(png|jpe?g|gif|webp|avif|bmp)$/i;
  const rawUrl = (p) => '/api/raw?path=' + encodeURIComponent(p);
  const prettyPath = (dir) => dir.split('/').map((s, i) => (i === 0 ? pretty(s) : s)).join(' / ');
  const isDark = () => S.theme === 'dark' || (S.theme === 'system' && matchMedia('(prefers-color-scheme: dark)').matches);
  // "Stubaier Gletscher 01 - Snowy mountains" -> "Snowy mountains"; plain file names give no caption
  const captionFromName = (name) => { const t = noExt(name).replace(/\.[a-z0-9]+$/i, ''); const i = t.indexOf(' - '); return i > 0 ? t.slice(i + 3) : ''; };

  const S = {
    entries: [], v: '', notes: [], dirs: [], attach: [], resolve: () => null, attachResolve: () => null,
    scope: store.get('scope', ''), theme: store.get('theme', 'system'),
    expanded: new Set(store.get('expanded', null) || []), firstRun: store.get('expanded', null) === null,
    panel: store.get('panel', true), route: { name: 'home' }, prevHash: '#/',
    note: null, outline: [], backlinks: [], graph: null, graph3d: store.get('graph3d', false), recent: store.get('recent', []), pending: 0, google: null,
  };

  /* ---------- api ---------- */
  async function api(url, opts = {}) {
    const method = opts.method || 'GET';
    const o = { method, credentials: 'same-origin', headers: {}, keepalive: !!opts.keepalive };
    if (method !== 'GET') {
      o.headers['Content-Type'] = 'application/json';
      o.headers['X-Requested-With'] = 'brain';
      o.body = JSON.stringify(opts.body || {});
    }
    let res;
    try { res = await fetch(url, o); } catch { throw Object.assign(new Error('You are offline'), { offline: true }); }
    let data = null;
    try { data = await res.json(); } catch { /* no body */ }
    if (res.status === 401 && !url.includes('/login')) { showLogin(); throw Object.assign(new Error('Signed out'), { status: 401 }); }
    if (!res.ok) throw Object.assign(new Error((data && data.error) || 'Request failed'), { status: res.status, data });
    return data;
  }

  /* ---------- toasts, modals, menus ---------- */
  function toast(msg, { action, onAction, error, ms = 5000 } = {}) {
    const box = $('#toasts');
    // an identical toast is replaced, never stacked (its old Undo would be stale)
    const dupe = $$('.toast', box).find((t) => t.firstChild.textContent === msg && !t.dataset.dead);
    if (dupe) { if (action) dupe.remove(); else return; }
    const el = document.createElement('div');
    el.className = 'toast' + (error ? ' error' : '');
    el.innerHTML = `<span>${esc(msg)}</span>${action ? `<button class="toast-btn">${esc(action)}</button>` : ''}`;
    box.appendChild(el);
    requestAnimationFrame(() => el.classList.add('in'));
    const kill = () => { el.dataset.dead = '1'; el.classList.remove('in'); setTimeout(() => el.remove(), 180 * motion()); };
    if (action) $('.toast-btn', el).onclick = () => { kill(); onAction && onAction(); };
    setTimeout(kill, ms);
  }

  const layers = [];
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && layers.length && !layers[layers.length - 1].sticky) { e.preventDefault(); layers[layers.length - 1].close(); }
  });
  function modal(html, cls = '', { sticky = false } = {}) {
    const wrap = document.createElement('div');
    wrap.className = 'modal';
    wrap.innerHTML = `<div class="modal-scrim"></div><div class="dialog ${cls}" role="dialog" aria-modal="true">${html}</div>`;
    document.body.appendChild(wrap);
    const prev = document.activeElement;
    requestAnimationFrame(() => wrap.classList.add('in'));
    let closed = false;
    const layer = {
      el: wrap, dlg: $('.dialog', wrap),
      close() {
        if (closed) return;
        closed = true;
        layers.splice(layers.indexOf(layer), 1);
        wrap.classList.remove('in');
        setTimeout(() => { wrap.remove(); if (prev && prev.focus && document.contains(prev)) prev.focus(); }, 240 * motion());
        layer.onClose && layer.onClose();
      },
    };
    layer.sticky = sticky;
    layers.push(layer);
    $('.modal-scrim', wrap).addEventListener('pointerdown', () => { if (!sticky) layer.close(); });
    const first = $('input, select, textarea', wrap);
    if (first) setTimeout(() => { first.focus(); if (first.select) first.select(); }, 30);
    return layer;
  }

  function promptDialog({ title, label, value = '', confirm = 'Save', placeholder = '' }) {
    return new Promise((resolve) => {
      const m = modal(`<form><h2>${esc(title)}</h2><label class="field"><span>${esc(label)}</span><input name="v" value="${esc(value)}" placeholder="${esc(placeholder)}" autocomplete="off" autocapitalize="off" spellcheck="false"></label><p class="err" hidden></p><div class="actions"><button type="button" class="btn" data-x>Cancel</button><button class="btn primary">${esc(confirm)}</button></div></form>`);
      let done = false;
      m.onClose = () => { if (!done) resolve(null); };
      $('[data-x]', m.el).onclick = () => m.close();
      $('form', m.el).onsubmit = (e) => { e.preventDefault(); const v = $('input', m.el).value.trim(); if (!v) return; done = true; resolve(v); m.close(); };
    });
  }
  function confirmDialog({ title, body, confirm = 'Delete', danger = true }) {
    return new Promise((resolve) => {
      const m = modal(`<form><h2>${esc(title)}</h2><p class="muted">${esc(body)}</p><div class="actions"><button type="button" class="btn" data-x>Cancel</button><button class="btn ${danger ? 'danger' : 'primary'}">${esc(confirm)}</button></div></form>`);
      let done = false;
      m.onClose = () => { if (!done) resolve(false); };
      $('[data-x]', m.el).onclick = () => m.close();
      $('form', m.el).onsubmit = (e) => { e.preventDefault(); done = true; resolve(true); m.close(); };
    });
  }

  function openMenu(anchor, items, at) {
    const wrap = document.createElement('div');
    wrap.className = 'menu-wrap';
    wrap.innerHTML = `<div class="menu-scrim"></div><div class="menu" role="menu">${items.map((it, i) => (it === '-' ? '<hr>' : `<button class="menu-item${it.danger ? ' danger' : ''}" role="menuitem" data-i="${i}">${it.icon ? I(it.icon) : '<span class="icon"></span>'}<span>${esc(it.label)}</span>${it.check ? I('check', 'tick') : ''}</button>`)).join('')}</div>`;
    document.body.appendChild(wrap);
    const menu = $('.menu', wrap);
    const r = anchor ? anchor.getBoundingClientRect() : { left: at.x, right: at.x, top: at.y, bottom: at.y, width: 0, height: 0 };
    const mw = menu.offsetWidth, mh = menu.offsetHeight;
    const x = Math.max(8, Math.min(window.innerWidth - mw - 8, anchor ? r.right - mw : r.left));
    let y = r.bottom + 4;
    if (y + mh > window.innerHeight - 8) y = Math.max(8, r.top - mh - 4);
    menu.style.setProperty('--x', x + 'px');
    menu.style.setProperty('--y', y + 'px');
    menu.style.transformOrigin = `${Math.max(0, r.left + r.width / 2 - x)}px ${y > r.top ? 0 : mh}px`;
    requestAnimationFrame(() => wrap.classList.add('in'));
    let closed = false;
    const layer = {
      close() {
        if (closed) return;
        closed = true;
        layers.splice(layers.indexOf(layer), 1);
        wrap.classList.remove('in');
        setTimeout(() => wrap.remove(), 180 * motion());
      },
    };
    layers.push(layer);
    $('.menu-scrim', wrap).addEventListener('pointerdown', () => layer.close());
    menu.addEventListener('click', (e) => {
      const b = e.target.closest('.menu-item');
      if (!b) return;
      layer.close();
      items[Number(b.dataset.i)].run();
    });
    const first = $('.menu-item', menu);
    if (first) first.focus();
    menu.addEventListener('keydown', (e) => {
      const btns = $$('.menu-item', menu), i = btns.indexOf(document.activeElement);
      if (e.key === 'ArrowDown') { e.preventDefault(); btns[(i + 1) % btns.length].focus(); }
      if (e.key === 'ArrowUp') { e.preventDefault(); btns[(i - 1 + btns.length) % btns.length].focus(); }
    });
  }

  /* ---------- vault model ---------- */
  function setEntries(entries, v) {
    S.entries = entries; S.v = v;
    S.notes = entries.filter((e) => e.t === 'f');
    S.dirs = entries.filter((e) => e.t === 'd');
    S.attach = entries.filter((e) => e.t === 'a');
    S.byPath = new Map(S.notes.map((n) => [n.p, n]));
    S.resolve = MD.makeResolver(S.notes.map((n) => n.p));
    S.attachResolve = (name) => {
      const t = String(name).trim().toLowerCase();
      const hit = S.attach.find((a) => a.p.toLowerCase() === t || a.p.toLowerCase().endsWith('/' + t));
      return hit ? hit.p : null;
    };
    if (S.firstRun) {
      S.dirs.filter((d) => !d.p.includes('/')).forEach((d) => S.expanded.add(d.p));
      S.firstRun = false; store.set('expanded', [...S.expanded]);
    }
  }
  const topDirs = () => S.dirs.filter((d) => !d.p.includes('/'));
  const inScope = (p) => !S.scope || p === S.scope || p.startsWith(S.scope + '/');
  const capturedCount = () => S.notes.filter((n) => isCaptured(n.p)).length;

  async function refreshTree() {
    const d = await api('/api/tree');
    setEntries(d.entries, d.v);
    S.pending = d.pending || 0;
    if (S.scope && !topDirs().some((x) => x.p === S.scope)) S.scope = '';
    renderScopes(); renderTree(); renderBadges();
    // lists on the page (areas, folders) must show what just changed
    if (['home', 'folder'].includes(S.route.name) && !layers.length) { const sc = $('.scroll'), top = sc ? sc.scrollTop : 0; if (S.route.name === 'home') viewHome(); else viewFolder(S.route.path); const n = $('.scroll'); if (n) n.scrollTop = top; }
  }

  /* ---------- shell ---------- */
  function buildShell() {
    $('#app').innerHTML = `
      <div class="app" id="shell" data-overlay="" data-panel="${S.panel ? 'open' : 'closed'}">
        <div class="scrim" data-act="close-overlays"></div>
        <aside class="side" id="side" aria-label="Notes">
          <div class="side-head">
            <div class="brand"><a class="brand-link" href="#/" aria-label="Home">${I('brain')}<span>Brain</span></a></div>
            <button class="icon-btn" data-act="new-note" aria-label="New note" title="New note">${I('file-plus')}</button>
            <button class="icon-btn" data-act="new-folder" aria-label="New folder" title="New folder">${I('folder-plus')}</button>
            <button class="icon-btn" data-act="theme" data-theme-btn aria-label="Switch theme" title="Switch theme">${I('sun')}</button>
            <button class="icon-btn" data-act="app-menu" aria-label="Menu" title="Menu">${I('ellipsis')}</button>
          </div>
          <button class="search-field" data-act="palette">${I('search')}<span>Search notes</span><kbd>Ctrl K</kbd></button>
          <div class="scopes" id="scopes" role="tablist" aria-label="Context"></div>
          <nav class="tree" id="tree" role="tree" aria-label="Files"></nav>
          <div class="acct-slot" data-google></div>
          <div class="side-foot">
            <a class="nav-item" href="#/" data-nav="home">${I('house')}<span>Home</span></a>
            <a class="nav-item" href="#/inbox" data-nav="inbox">${I('inbox')}<span>Inbox</span><span class="badge" data-badge hidden></span></a>
            <a class="nav-item" href="#/graph" data-nav="graph">${I('network')}<span>Graph</span></a>
            <a class="nav-item" href="#/connect" data-nav="connect">${I('plug')}<span>AI access</span></a>
            ${S.hasAgents ? `<a class="nav-item" href="#/agents" data-nav="agents">${I('bot')}<span>Agents</span></a>` : ''}
            ${S.hasFamily ? `<a class="nav-item" href="#/stamboom" data-nav="family">${I('users')}<span>Stamboom</span></a>` : ''}
          </div>
        </aside>
        <main class="main" id="main"></main>
        <aside class="panel" id="panel" aria-label="Note details"></aside>
        <nav class="tabbar" id="tabbar" aria-label="Primary">
          <a href="#/" data-nav="home">${I('house')}<span>Home</span></a>
          <button data-act="drawer" aria-label="Files and folders">${I('folder')}<span>Files</span></button>
          <button data-act="palette">${I('search')}<span>Search</span></button>
          <a href="#/graph" data-nav="graph">${I('network')}<span>Graph</span></a>
          <a href="#/inbox" data-nav="inbox">${I('inbox')}<span>Inbox</span><span class="badge" data-badge hidden></span></a>
        </nav>
      </div>`;
  }

  function renderScopes() {
    const el = $('#scopes');
    if (!el) return;
    el.innerHTML = [`<button class="chip${S.scope ? '' : ' on'}" role="tab" aria-selected="${!S.scope}" data-scope="">All</button>`]
      .concat(topDirs().map((d) => `<button class="chip${S.scope === d.p ? ' on' : ''}" role="tab" aria-selected="${S.scope === d.p}" data-scope="${esc(d.p)}">${dotFor(d.p)}${esc(pretty(d.name || basename(d.p)))}</button>`)).join('');
  }
  function setScope(s) {
    S.scope = s; store.set('scope', s);
    renderScopes(); renderTree();
    if (['home', 'inbox', 'graph'].includes(S.route.name)) renderRoute();
  }

  function renderBadges() {
    const n = capturedCount() + S.pending;
    $$('[data-badge]').forEach((b) => { b.hidden = !n; b.textContent = n; });
  }
  function setActiveNav() {
    const cur = S.route.name === 'review' ? 'inbox' : S.route.name;
    $$('[data-nav]').forEach((a) => a.classList.toggle('on', a.dataset.nav === cur));
  }

  /* ---------- tree ---------- */
  const cmpNode = (a, b) => (a.t === 'd') !== (b.t === 'd') ? (a.t === 'd' ? -1 : 1) : a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' });
  function buildTree() {
    const root = { children: new Map() };
    for (const e of S.entries) {
      if (e.t === 'a' || !inScope(e.p)) continue;
      const relp = S.scope ? e.p.slice(S.scope.length + 1) : e.p;
      if (!relp) continue;
      let cur = root, acc = S.scope || '';
      relp.split('/').forEach((part, i, arr) => {
        acc = acc ? acc + '/' + part : part;
        let n = cur.children.get(part);
        if (!n) { n = { name: part, p: acc, t: 'd', children: new Map() }; cur.children.set(part, n); }
        if (i === arr.length - 1) n.t = e.t;
        cur = n;
      });
    }
    return root;
  }
  const cmpPath = (a, b) => basename(a.p).localeCompare(basename(b.p), undefined, { numeric: true, sensitivity: 'base' });
  const countNotes = (node) => { let c = 0; for (const ch of node.children.values()) c += ch.t === 'd' ? countNotes(ch) : (/^readme\.md$/i.test(ch.name) ? 0 : 1); return c; };
  function treeHtml(node, depth) {
    return [...node.children.values()].sort(cmpNode).map((n) => {
      const active = S.note && S.note.p === n.p && S.route.name === 'note' ? ' active' : '';
      if (n.t === 'd') {
        const open = S.expanded.has(n.p);
        const cap = n.name === '_captured';
        const count = cap ? [...n.children.values()].filter((c) => c.t === 'f' && !/^readme\.md$/i.test(c.name)).length : 0;
        const total = countNotes(n);
        const label = depth === 0 && !S.scope || cap ? pretty(n.name) : n.name;
        const here = S.route.name === 'folder' && S.route.path === n.p ? ' active' : '';
        const lead = depth === 0 && !S.scope ? dotFor(n.p) : I(cap ? 'sparkles' : open ? 'folder-open' : 'folder');
        return `<div class="row dir${here}" data-d="${depth}" data-p="${esc(n.p)}" data-t="d" draggable="true" role="treeitem" aria-expanded="${open}" tabindex="0" title="${esc(n.p)}">${I('chevron-right', 'chev' + (open ? ' open' : ''))}${lead}<span class="label">${esc(label)}</span>${count ? `<span class="badge">${count}</span>` : `${total ? `<span class="num">${total}</span>` : ""}`}<button class="more" data-act="row-menu" aria-label="Actions for ${esc(n.name)}">${I('ellipsis')}</button></div>${open ? `<div class="kids" role="group">${treeHtml(n, depth + 1)}</div>` : ''}`;
      }
      return `<div class="row file${active}" data-d="${depth}" data-p="${esc(n.p)}" data-t="f" draggable="true" role="treeitem" tabindex="0" title="${esc(n.p)}"${active ? ' aria-current="page"' : ''}>${I('file-text')}<span class="label">${esc(noExt(n.name))}</span><button class="more" data-act="row-menu" aria-label="Actions for ${esc(noExt(n.name))}">${I('ellipsis')}</button></div>`;
    }).join('');
  }
  function renderTree() {
    const el = $('#tree');
    if (!el) return;
    const top = el.scrollTop;
    const html = treeHtml(buildTree(), 0);
    el.innerHTML = html || `<p class="empty">No notes here yet. Tap ${I('file-plus')} to write the first one.</p>`;
    el.scrollTop = top;
  }
  // keep the current note visible in the file list (only scrolls when it is out of view)
  function revealActiveRow() {
    const el = $('#tree');
    const row = el && $('.row.active', el);
    if (!row) return;
    const a = row.getBoundingClientRect(), b = el.getBoundingClientRect();
    if (a.top < b.top + 8 || a.bottom > b.bottom - 8) el.scrollTop += (a.top + a.height / 2) - (b.top + b.height / 2);
  }
  function revealInTree(p) {
    let changed = false;
    const parts = p.split('/').slice(0, -1);
    let acc = '';
    for (const part of parts) { acc = acc ? acc + '/' + part : part; if (!S.expanded.has(acc)) { S.expanded.add(acc); changed = true; } }
    if (changed) store.set('expanded', [...S.expanded]);
  }
  function toggleDir(p) {
    if (S.expanded.has(p)) S.expanded.delete(p); else S.expanded.add(p);
    store.set('expanded', [...S.expanded]);
    renderTree();
  }

  function rowMenu(row, at) {
    const p = row.dataset.p, isDir = row.dataset.t === 'd';
    const items = isDir
      ? [
        { label: 'Open folder page', icon: 'folder-open', run: () => go(dirHash(p)) },
        { label: 'New note here', icon: 'file-plus', run: () => newNoteDialog({ folder: p }) },
        { label: 'New subfolder', icon: 'folder-plus', run: () => newFolder(p) },
        '-',
        { label: 'Rename', icon: 'pencil', run: () => renameItem(p) },
        { label: 'Move to…', icon: 'folder-input', run: () => moveItem(p) },
        '-',
        { label: 'Delete', icon: 'trash-2', danger: true, run: () => deleteItem(p, true) },
      ]
      : [
        { label: 'Open', icon: 'eye', run: () => go(noteHash(p)) },
        { label: 'Edit', icon: 'pencil', run: () => go(noteHash(p, true)) },
        { label: 'Rename', icon: 'pencil', run: () => renameItem(p) },
        { label: 'Move to…', icon: 'folder-input', run: () => moveItem(p) },
        { label: 'Copy link', icon: 'link', run: () => copyText(`[[${S.notes.filter((n) => titleOf(n.p).toLowerCase() === titleOf(p).toLowerCase()).length > 1 ? noExt(p) : titleOf(p)}]]`, 'link') },
        '-',
        { label: 'Delete', icon: 'trash-2', danger: true, run: () => deleteItem(p, false) },
      ];
    openMenu(at ? null : $('.more', row), items, at);
  }
  async function copyText(t, label) {
    try { await navigator.clipboard.writeText(t); toast(label ? 'Copied ' + label : 'Copied'); } catch { toast('Could not copy', { error: true }); }
  }

  /* ---------- file operations ---------- */
  async function newFolder(parent) {
    const name = await promptDialog({ title: 'New folder', label: 'Folder name', confirm: 'Create' });
    if (!name) return;
    try {
      const p = (parent ? parent + '/' : '') + name.replace(/[\\:*?"<>|]/g, '').replace(/^\.+/, '');
      await api('/api/mkdir', { method: 'POST', body: { path: p } });
      S.expanded.add(parent || p); S.expanded.add(p); store.set('expanded', [...S.expanded]);
      await refreshTree();
    } catch (e) { toast(e.message, { error: true }); }
  }
  async function renameItem(p) {
    const isFile = S.byPath.has(p);
    const cur = isFile ? titleOf(p) : basename(p);
    const name = await promptDialog({ title: 'Rename', label: 'New name', value: cur, confirm: 'Rename' });
    if (!name || name === cur) return;
    const clean = name.replace(/[\\/:*?"<>|]/g, '').replace(/^\.+/, '').trim();
    if (!clean) return;
    const to = (dirname(p) ? dirname(p) + '/' : '') + clean + (isFile ? '.md' : '');
    await doMove(p, to, { undo: true });
  }
  async function moveItem(p) {
    const own = p;
    const folders = [''].concat(S.dirs.map((d) => d.p).filter((d) => d !== own && !d.startsWith(own + '/')));
    const m = modal(`<form><h2>Move “${esc(basename(p).replace(/\.md$/, ''))}”</h2><label class="field"><span>Destination folder</span><select name="f">${folders.map((f) => `<option value="${esc(f)}"${f === dirname(p) ? ' selected' : ''}>${esc(f || '/ (top level)')}</option>`).join('')}</select></label><div class="actions"><button type="button" class="btn" data-x>Cancel</button><button class="btn primary">Move</button></div></form>`);
    $('[data-x]', m.el).onclick = () => m.close();
    $('form', m.el).onsubmit = async (e) => {
      e.preventDefault();
      const f = $('select', m.el).value;
      m.close();
      if (f === dirname(p)) return;
      await doMove(p, (f ? f + '/' : '') + basename(p), { undo: true });
    };
  }
  async function doMove(from, to, { undo } = {}) {
    try {
      await flush();
      await api('/api/rename', { method: 'POST', body: { from, to } });
      if (S.note) {
        if (S.note.p === from) S.note.p = to;
        else if (S.note.p.startsWith(from + '/')) S.note.p = to + S.note.p.slice(from.length);
      }
      if (S.expanded.has(from)) { S.expanded.delete(from); S.expanded.add(to); }
      revealInTree(to);
      await refreshTree();
      if (S.route.name === 'note' && S.note) {
        const h = noteHash(S.note.p, S.route.edit);
        if (location.hash !== h) history.replaceState(null, '', h);
        S.route.path = S.note.p;
        await reloadCurrentNote(true);
      }
      if (undo) toast('Moved', { action: 'Undo', onAction: () => doMove(to, from) });
    } catch (e) { toast(e.message, { error: true }); }
  }
  async function deleteItem(p, isDir) {
    if (isDir) {
      const n = S.notes.filter((x) => x.p.startsWith(p + '/')).length;
      if (!(await confirmDialog({ title: `Delete “${basename(p)}”?`, body: `The folder and its ${n} note${n === 1 ? '' : 's'} move to the trash. You can undo right after.` }))) return;
    }
    try {
      await flush();
      const wasOpen = S.note && (S.note.p === p || S.note.p.startsWith(p + '/'));
      const r = await api('/api/delete', { method: 'POST', body: { path: p } });
      if (wasOpen) { S.note = null; go('#/'); }
      await refreshTree();
      toast(`Moved “${basename(p).replace(/\.md$/, '')}” to trash`, {
        action: 'Undo',
        onAction: async () => {
          try { await api('/api/restore', { method: 'POST', body: { trash: r.trash, to: p } }); await refreshTree(); if (wasOpen && !isDir) go(noteHash(p)); } catch (e) { toast(e.message, { error: true }); }
        },
      });
    } catch (e) { toast(e.message, { error: true }); }
  }

  async function newNoteDialog({ folder, name = '' } = {}) {
    await flush();
    const cur = folder != null ? folder : (S.note && S.route.name === 'note' ? dirname(S.note.p) : S.scope);
    const tpls = S.notes.filter((n) => dirname(n.p) === '00_System/_templates');
    const folders = [''].concat(S.dirs.map((d) => d.p).filter((d) => !d.startsWith('00_System/_templates')));
    const m = modal(`<form><h2>New note</h2>
      <label class="field"><span>Name</span><input name="name" value="${esc(name)}" placeholder="Note name" autocomplete="off" spellcheck="false"></label>
      <label class="field"><span>Folder</span><select name="folder">${folders.map((f) => `<option value="${esc(f)}"${f === cur ? ' selected' : ''}>${esc(f || '/ (top level)')}</option>`).join('')}</select></label>
      ${tpls.length ? `<div class="field"><span>Template</span><div class="chips"><button type="button" class="chip on" data-tpl="">Blank</button>${tpls.map((t) => `<button type="button" class="chip" data-tpl="${esc(t.p)}">${esc(titleOf(t.p))}</button>`).join('')}</div></div>` : ''}
      <p class="err" hidden></p>
      <div class="actions"><button type="button" class="btn" data-x>Cancel</button><button class="btn primary">Create</button></div></form>`);
    let tpl = '';
    $$('[data-tpl]', m.el).forEach((b) => b.addEventListener('click', () => {
      tpl = b.dataset.tpl;
      $$('[data-tpl]', m.el).forEach((x) => x.classList.toggle('on', x === b));
    }));
    $('[data-x]', m.el).onclick = () => m.close();
    $('form', m.el).onsubmit = async (e) => {
      e.preventDefault();
      const err = $('.err', m.el);
      const raw = $('[name=name]', m.el).value.replace(/[\\:*?"<>|]/g, '').replace(/\/+/g, '/').replace(/^\/|\/$/g, '').trim();
      if (!raw || raw.split('/').some((s) => s.startsWith('.'))) { err.hidden = false; err.textContent = 'Give the note a name (no leading dots).'; return; }
      const f = $('[name=folder]', m.el).value;
      let p = (f ? f + '/' : '') + raw;
      if (!/\.md$/i.test(p)) p += '.md';
      let content = `# ${titleOf(p)}\n\n`;
      try {
        if (tpl) {
          const t = await api('/api/note?path=' + encodeURIComponent(tpl));
          content = t.content.replace(/\[(Title|Name)\]/g, titleOf(p));
        }
        await api('/api/note', { method: 'PUT', body: { path: p, content, create: true } });
        m.close();
        revealInTree(p);
        await refreshTree();
        go(noteHash(p, true));
      } catch (er) { err.hidden = false; err.textContent = er.message; }
    };
  }

  /* ---------- routing ---------- */
  function parseHash() {
    const h = location.hash.replace(/^#/, '') || '/';
    const [pathPart, query = ''] = h.split('?');
    const q = new URLSearchParams(query);
    const seg = pathPart.split('/').filter(Boolean);
    if (!seg.length) return { name: 'home' };
    const rest = seg.slice(1).map((s) => { try { return decodeURIComponent(s); } catch { return s; } }).join('/');
    switch (seg[0]) {
      case 'n': return { name: 'note', path: rest, edit: false, h: q.get('h') };
      case 'e': return { name: 'note', path: rest, edit: true, h: q.get('h') };
      case 'd': return { name: 'folder', path: rest };
      case 'graph': return { name: 'graph' };
      case 'inbox': return { name: 'inbox' };
      case 'review': return { name: 'review', id: rest };
      case 'connect': return { name: 'connect' };
      case 'agents': return { name: 'agents' };
      case 'stamboom': return { name: 'family' };
      case 'new': return { name: 'new', q: rest };
      case 'search': return { name: 'search', q: rest };
      default: return { name: 'home' };
    }
  }
  function go(hash) { if (location.hash === hash) renderRoute(); else location.hash = hash; }
  const docked = () => matchMedia('(min-width: 1180px)').matches;
  function closeOverlays() { const a = $('#shell'); if (a) a.dataset.overlay = ''; }

  let routeToken = 0;
  async function renderRoute() {
    const token = ++routeToken;
    const r = parseHash();
    if (r.name === 'new') { history.replaceState(null, '', S.prevHash); newNoteDialog({ name: r.q }); return; }
    if (r.name === 'search') { history.replaceState(null, '', S.prevHash); openPalette(r.q); return; }
    await flush();
    if (token !== routeToken) return;
    if (S.graph && r.name !== 'graph') { saveGraphView(); S.graph.destroy(); S.graph = null; }
    if (S.agentsView) { S.agentsView.destroy(); S.agentsView = null; }
    if (S.familyView) { S.familyView.destroy(); S.familyView = null; }
    S.route = r;
    S.prevHash = location.hash || '#/';
    closeOverlays();
    setActiveNav();
    document.title = 'Brain';
    if (r.name === 'home') viewHome();
    else if (r.name === 'folder') viewFolder(r.path);
    else if (r.name === 'graph') viewGraph();
    else if (r.name === 'inbox') viewInbox();
    else if (r.name === 'review') viewReview(r.id);
    else if (r.name === 'connect') viewConnect();
    else if (r.name === 'agents') viewAgents();
    else if (r.name === 'family') viewFamily();
    else await openNote(r.path, r);
    renderTree();
    revealActiveRow();
    renderPanel();
    $('#shell').dataset.view = r.name;
    $('#shell').dataset.edit = String(r.name === 'note' && !!r.edit);
  }

  /* ---------- topbar helper ---------- */
  const topbar = (inner) => `<header class="topbar"><button class="icon-btn only-narrow" data-act="drawer" aria-label="Open files">${I('menu')}</button>${inner}</header>`;

  /* ---------- agents (agents.js) ---------- */
  function homeAgents() {
    const el = $('[data-home-agents]');
    if (el) api('/api/agents?brief=1').then((d) => { el.textContent = d.running ? `${d.running} agent${d.running === 1 ? '' : 's'} working now` : 'Agents: none working now'; }).catch(() => {});
  }
  function viewAgents() {
    $('#main').innerHTML = topbar('<div class="crumbs"><strong>Agents</strong></div>') + '<div class="scroll"><div class="page wide" id="agents"><p class="muted">Loading…</p></div></div>';
    document.title = 'Agents · Brain';
    S.agentsView = AgentsView.mount($('#agents'), { api });
  }

  /* ---------- family tree (family.js) ---------- */
  function viewFamily() {
    $('#main').innerHTML = topbar('<div class="crumbs"><strong>Stamboom</strong></div>') + '<div class="scroll"><div class="page wide" id="family"><p class="muted">Laden…</p></div></div>';
    document.title = 'Stamboom · Brain';
    S.familyView = FamilyView.mount($('#family'), { api });
  }

  /* ---------- home ---------- */
  const isTemplate = (p) => p.startsWith('00_System/_templates');
  const realNotes = () => S.notes.filter((n) => !isTemplate(n.p));
  const firstImageUnder = (dir) => {
    const own = S.attach.find((a) => dirname(a.p) === dir && IMG_RE.test(a.p));
    return own || S.attach.find((a) => a.p.startsWith(dir + '/') && IMG_RE.test(a.p));
  };
  const itemRow = (n, { sub = true } = {}) => `<li><a class="item" href="${noteHash(n.p)}">${dotFor(n.p)}<span class="item-main"><span class="item-title">${esc(titleOf(n.p))}</span>${sub ? `<span class="item-sub">${esc(prettyPath(dirname(n.p)) || 'Top level')}</span>` : ''}</span><span class="item-meta">${ago(n.m)}</span></a></li>`;
  const folderCard = (d, { cover = true } = {}) => {
    const own = S.notes.filter((n) => n.p.startsWith(d.p + '/') && !isTemplate(n.p));
    const cnt = own.filter((n) => !/(^|\/)_captured\//.test(n.p) || isCaptured(n.p)).length;
    const cap = own.filter((n) => isCaptured(n.p)).length;
    const latest = own.slice().sort((a, b) => b.m - a.m)[0];
    const img = cover ? firstImageUnder(d.p) : null;
    const top = !d.p.includes('/');
    return `<a class="card ${top ? 'area' : 'folder-card'}${img ? ' has-cover' : ''}" data-area="${areaKey(d.p)}" href="${dirHash(d.p)}">${img ? `<span class="cover"><img src="${rawUrl(img.p)}" alt="" loading="lazy" decoding="async"></span>` : ''}<span class="card-body">${top ? `<span class="card-num">${esc(areaKey(d.p) || '')}</span>` : ''}<span class="card-title">${esc(top ? pretty(d.name || basename(d.p)) : basename(d.p))}</span><span class="card-sub">${cnt} note${cnt === 1 ? '' : 's'}${cap ? ` · <b>${cap} to review</b>` : ''}</span><span class="card-foot">${latest ? `Updated ${ago(latest.m)}` : 'Empty'}</span></span></a>`;
  };
  // The small living face on the home page that opens Jef.
  function jefButton(canvas) {
    if (!canvas || !window.JefFace) return;
    const calm = ['blij', 'knipoog', 'nieuwsgierig', 'ondeugend', 'cool', 'schattig', 'trots', 'denken', 'verrast'];
    let next = 3;
    JefFace.create(canvas, { tick(f, t) { if (t > next) { f.set(calm[Math.floor(Math.random() * calm.length)]); next = t + 3 + Math.random() * 4; } } });
  }
  function viewHome() {
    const main = $('#main');
    const notes = realNotes();
    const recent = notes.slice().sort((a, b) => b.m - a.m).slice(0, 8);
    const visited = S.recent.map((p) => S.byPath.get(p)).filter(Boolean).slice(0, 6);
    const areas = topDirs().slice().sort(cmpPath);
    const trips = S.dirs.filter((d) => areaKey(d.p) === '06' && d.p.split('/').length === 2)
      .map((d) => ({ d, m: Math.max(0, ...S.notes.filter((n) => n.p.startsWith(d.p + '/')).map((n) => n.m)), img: firstImageUnder(d.p) }))
      .filter((t) => t.img).sort((a, b) => b.m - a.m).slice(0, 8);
    main.innerHTML = topbar(`<div class="crumbs"><strong>Home</strong></div><div class="spacer"></div><button class="icon-btn" data-act="new-note" aria-label="New note" title="New note">${I('file-plus')}</button>`) + `
      <div class="scroll"><div class="page wide">
        <header class="hero"><div class="hero-row"><div><h1>Your brain</h1><p class="muted">${notes.length} notes in ${areas.length} areas</p></div><a class="jef" href="/robot/" aria-label="Talk to Jef" title="Talk to Jef"><canvas data-jef></canvas></a></div><div class="home-google" data-google></div></header>
        <button class="home-search" data-act="palette">${I('search')}<span>Search all notes…</span><kbd>Ctrl K</kbd></button>
        ${S.hasAgents ? `<a class="home-agents" href="#/agents">${I('bot')}<span data-home-agents>Agents and their steps</span>${I('chevron-right')}</a>` : ''}
        ${S.hasApp ? `<a class="home-agents" href="/app/Jefke.apk?v=1.1" download="Jefke.apk">${I('download')}<span>Download the Jef app</span>${I('chevron-right')}</a>` : ''}
        ${visited.length ? `<section><h2>Continue</h2><div class="hscroll">${visited.map((n) => `<a class="chip-card" data-area="${areaKey(n.p)}" href="${noteHash(n.p)}"><span class="chip-card-t">${esc(titleOf(n.p))}</span><span class="chip-card-s">${esc(prettyPath(dirname(n.p)) || 'Top level')}</span></a>`).join('')}</div></section>` : ''}
        <section><h2>Areas</h2><div class="cards">${areas.map((d) => folderCard(d, { cover: false })).join('')}</div></section>
        ${trips.length ? `<section><h2>Memories</h2><div class="hscroll trips">${trips.map((t) => `<a class="trip" href="${dirHash(t.d.p)}"><span class="cover"><img src="${rawUrl(t.img.p)}" alt="" loading="lazy" decoding="async"></span><span class="trip-t">${esc(basename(t.d.p))}</span></a>`).join('')}</div></section>` : ''}
        <section><h2>Recently changed</h2>${recent.length ? `<ul class="list">${recent.map((n) => itemRow(n)).join('')}</ul>` : '<p class="empty">Nothing yet. Create your first note with the New note button.</p>'}</section>
      </div></div>`;
    document.title = 'Brain';
    renderGoogle();
    homeAgents();
    jefButton($('[data-jef]'));
  }

  /* ---------- breadcrumbs ---------- */
  function trail(p, { self = false } = {}) {
    const parts = p.split('/');
    const upto = self ? parts : parts.slice(0, -1);
    let acc = '';
    const links = upto.map((s, i) => {
      acc = acc ? acc + '/' + s : s;
      const last = self && i === upto.length - 1;
      const label = i === 0 ? pretty(s) : s;
      return last ? `<span class="cur" aria-current="page">${esc(label)}</span>` : `<a href="${dirHash(acc)}">${esc(label)}</a>`;
    });
    return `<nav class="trail" aria-label="Path"><a href="#/" class="trail-home" aria-label="Home">${I('house')}</a>${links.map((l) => `<span class="sep" aria-hidden="true">›</span>${l}`).join('')}</nav>`;
  }

  /* ---------- folder page ---------- */
  function viewFolder(p) {
    const main = $('#main');
    const dir = S.dirs.find((d) => d.p === p);
    if (!dir) {
      main.innerHTML = topbar(`<div class="crumbs"><strong>Not found</strong></div>`) + `<div class="scroll"><div class="page"><p class="empty">There is no folder “${esc(p)}”.</p><p><a class="btn" href="#/">Go home</a></p></div></div>`;
      return;
    }
    const kids = S.entries.filter((e) => dirname(e.p) === p);
    const subs = kids.filter((e) => e.t === 'd').sort(cmpPath);
    const notes = kids.filter((e) => e.t === 'f' && !/^readme\.md$/i.test(basename(e.p))).sort((a, b) => b.m - a.m);
    const imgs = kids.filter((e) => e.t === 'a' && IMG_RE.test(e.p)).sort((a, b) => a.p.localeCompare(b.p, undefined, { numeric: true }));
    const title = p.includes('/') ? basename(p) : pretty(basename(p));
    const story = areaKey(p) === '06' && S.byPath.get(p + '/' + basename(p) + '.md');
    const cover = areaKey(p) === '06' && p.includes('/') && imgs[0];
    const total = S.notes.filter((n) => n.p.startsWith(p + '/') && !isTemplate(n.p)).length;
    main.innerHTML = topbar(`<div class="crumbs"><strong>${esc(title)}</strong></div><div class="spacer"></div><button class="icon-btn" data-act="new-note-here" data-p="${esc(p)}" aria-label="New note here" title="New note here">${I('file-plus')}</button>`) + `
      <div class="scroll"><div class="page wide" data-area="${areaKey(p)}">
        ${trail(p, { self: true })}
        <header class="hero"><h1 class="folder-title">${dotFor(p)}${esc(title)}</h1><p class="muted">${total} note${total === 1 ? '' : 's'}${imgs.length ? ` · ${imgs.length} photo${imgs.length === 1 ? '' : 's'}` : ''}</p>${story ? `<a class="btn primary read-story" href="${noteHash(story.p)}">${I('book-open')}<span>Read the story</span></a>` : ''}</header>${cover ? `<img class="note-cover" src="${rawUrl(cover.p)}" alt="" decoding="async">` : ''}
        ${subs.length ? `<section><h2>Folders</h2><div class="cards">${subs.map((d) => folderCard(d)).join('')}</div></section>` : ''}
        ${notes.filter((n) => !story || n.p !== story.p).length ? `<section><h2>Notes</h2><ul class="list">${notes.filter((n) => !story || n.p !== story.p).map((n) => itemRow(n, { sub: false })).join('')}</ul></section>` : ''}
        ${imgs.length ? `<section><h2>Photos</h2><div class="photos gal" data-n="4">${imgs.map((a) => `<figure class="ph"><img src="${rawUrl(a.p)}" alt="${esc(noExt(basename(a.p)))}" loading="lazy" decoding="async">${captionFromName(basename(a.p)) ? `<figcaption>${esc(captionFromName(basename(a.p)))}</figcaption>` : ''}</figure>`).join('')}</div></section>` : ''}
        ${!subs.length && !notes.length && !imgs.length ? '<p class="empty">This folder is empty.</p>' : ''}
      </div></div>`;
    document.title = title + ' · Brain';
  }

  /* ---------- inbox: changes proposed by connected AIs + notes Claude captured ---------- */
  const OPS = { create: 'New note', replace: 'Rewrite', append: 'Add to note' };
  const statusIcon = { approved: 'circle-check', rejected: 'circle-x' };
  async function viewInbox() {
    const main = $('#main');
    main.innerHTML = topbar(`<div class="crumbs"><strong>Inbox</strong></div>`) + `<div class="scroll"><div class="page wide"><p class="muted">Loading…</p></div></div>`;
    let pend = [], recent = [];
    try { const d = await api('/api/proposals'); pend = d.pending; recent = d.recent; } catch (e) { if (e.status !== 401) toast(e.message, { error: true }); }
    if (S.route.name !== 'inbox') return;
    S.pending = pend.length; renderBadges();
    const items = S.notes.filter((n) => isCaptured(n.p) && inScope(n.p)).sort((a, b) => b.m - a.m);
    const pRow = (p) => `<li><a class="item" href="#/review/${esc(p.id)}">${I('bot')}<span class="item-main"><span class="item-title">${esc(OPS[p.op])}: ${esc(titleOf(p.path))}</span><span class="item-sub">${esc(p.tokenName)} · ${esc(dirname(p.path) || 'Top level')}</span>${p.reason ? `<span class="item-sub">${esc(p.reason)}</span>` : ''}</span><span class="item-meta">${ago(p.createdAt)}</span></a></li>`;
    const rRow = (p) => `<li class="item static">${I(statusIcon[p.status] || 'clock')}<span class="item-main"><span class="item-title">${p.status === 'approved' ? 'Approved' : 'Rejected'}: ${esc(titleOf(p.path))}</span><span class="item-sub">${esc(p.tokenName)}</span></span><span class="item-meta">${ago(p.decidedAt)}</span></li>`;
    main.innerHTML = topbar(`<div class="crumbs"><strong>Inbox</strong></div>`) + `
      <div class="scroll"><div class="page wide">
        <header class="hero"><h1>Inbox</h1><p class="muted">Changes that connected AIs propose wait here until you approve them. Notes Claude captured wait here for review.</p></header>
        ${pend.length ? `<section><h2>Waiting for your approval<span class="count">${pend.length}</span></h2><ul class="list">${pend.map(pRow).join('')}</ul></section>` : ''}
        ${items.length ? `<section><h2>Captured by Claude<span class="count">${items.length}</span></h2><ul class="list" id="inbox-list">${items.map((n) => `<li><a class="item" href="${noteHash(n.p)}" data-p="${esc(n.p)}">${I('sparkles')}<span class="item-main"><span class="item-title">${esc(titleOf(n.p))}</span><span class="item-sub" data-snip>${esc(pretty(n.p.split('/')[0]))}</span></span><span class="item-meta">${ago(n.m)}</span></a></li>`).join('')}</ul></section>` : ''}
        ${!pend.length && !items.length ? '<p class="empty">All clear. When a connected AI proposes a change, or Claude notices a goal, preference or design rule, it shows up here.</p>' : ''}
        ${recent.length ? `<section><h2>Recently decided</h2><ul class="list muted-list">${recent.map(rRow).join('')}</ul></section>` : ''}
        <p class="hint"><a href="#/connect">${I('plug')}Manage AI access</a></p>
      </div></div>`;
    for (const n of items.slice(0, 30)) {
      try {
        const d = await api('/api/note?path=' + encodeURIComponent(n.p));
        if (S.route.name !== 'inbox') return;
        const line = MD.parseFrontmatter(d.content).body.split('\n').map((l) => l.replace(/^[#>\-*\s]+/, '').trim()).filter(Boolean)[1] || '';
        const el = $(`#inbox-list [data-p="${CSS.escape(n.p)}"] [data-snip]`);
        if (el && line) el.textContent = line;
      } catch { /* ignore */ }
    }
  }

  /* ---------- review a proposed change ---------- */
  function diffHtml(oldText, newText) {
    const d = Diff.diff(oldText, newText);
    const rows = d.rows.map((r) => (r.t === '…'
      ? `<div class="dl gap">${I('ellipsis')}<span>${esc(r.s)}</span></div>`
      : `<div class="dl ${r.t === '+' ? 'add' : r.t === '-' ? 'del' : ''}"><span class="gut" aria-hidden="true">${r.t === ' ' ? '' : r.t === '+' ? '+' : '−'}</span><span class="txt">${esc(r.s) || '&nbsp;'}</span><span class="sr">${r.t === '+' ? ' (added)' : r.t === '-' ? ' (removed)' : ''}</span></div>`)).join('');
    return { html: rows, added: d.added, removed: d.removed };
  }
  async function viewReview(id) {
    const main = $('#main');
    main.innerHTML = topbar(`<div class="crumbs"><a class="back" href="#/inbox">Inbox</a><span>/</span><strong>Review</strong></div>`) + `<div class="scroll"><div class="page wide" id="rv"><p class="muted">Loading…</p></div></div>`;
    let p;
    try { p = await api('/api/proposal?id=' + encodeURIComponent(id)); } catch (e) {
      if (S.route.name !== 'review' || e.status === 401) return;
      $('#rv').innerHTML = `<p class="empty">${esc(e.message)}</p><p><a class="btn" href="#/inbox">Back to inbox</a></p>`;
      return;
    }
    if (S.route.name !== 'review' || S.route.id !== id) return;
    const d = p.result != null ? diffHtml(p.current, p.result) : null;
    const where = `${esc(dirname(p.path) || 'Top level')} / <b>${esc(basename(p.path))}</b>`;
    $('#rv').innerHTML = `
      <header class="hero"><h1>${esc(OPS[p.op])}: ${esc(titleOf(p.path))}</h1><p class="muted">From <b>${esc(p.tokenName)}</b> · ${ago(p.createdAt)} · ${where}</p></header>
      ${p.reason ? `<div class="note-card">${I('bot')}<span>${esc(p.reason)}</span></div>` : ''}
      ${p.problem ? `<div class="note-card warn">${I('triangle-alert')}<span>${esc(p.problem)}</span></div>` : ''}
      ${d ? `<div class="rv-bar"><div class="seg labeled" role="tablist" data-mode="read" aria-label="View"><span class="thumb"></span><button role="tab" aria-selected="true" data-act="rv-tab" data-tab="diff">${I('list')}<span>Changes</span></button><button role="tab" aria-selected="false" data-act="rv-tab" data-tab="preview">${I('eye')}<span>Preview</span></button></div><span class="stat"><b class="plus">+${d.added}</b> <b class="minus">−${d.removed}</b></span></div>
      <div class="diff" id="rv-diff" role="region" aria-label="Changes">${d.html}</div><div class="md rv-preview" id="rv-preview" hidden></div>` : ''}
      <div class="rv-actions"><button class="btn" data-act="rv-reject">Reject</button>${d ? '<button class="btn primary" data-act="rv-approve">Approve</button>' : ''}</div>`;
    S.review = p;
    if (d) {
      const fm = MD.parseFrontmatter(p.result);
      const box = $('#rv-preview');
      box.innerHTML = MD.render(fm.body, { resolve: S.resolve, attach: S.attachResolve, exists: (x) => S.byPath.has(x), dir: dirname(p.path) });
      MD.enhance(box);
      $$('input[type=checkbox]', box).forEach((c) => { c.disabled = true; });
    }
  }
  async function decide(kind, btn) {
    const p = S.review;
    if (!p) return;
    $$('.rv-actions .btn').forEach((b) => { b.disabled = true; });
    try {
      if (kind === 'approve') {
        await api('/api/proposals/approve', { method: 'POST', body: { id: p.id, seen: p.seen } });
        await refreshTree();
        toast(`${p.op === 'create' ? 'Created' : 'Updated'} “${titleOf(p.path)}”`, { action: 'Open', onAction: () => go(noteHash(p.path)) });
      } else {
        await api('/api/proposals/reject', { method: 'POST', body: { id: p.id } });
        await refreshTree();
        toast('Rejected');
      }
      S.review = null;
      go('#/inbox');
    } catch (e) {
      $$('.rv-actions .btn').forEach((b) => { b.disabled = false; });
      if (e.status === 401) return;
      toast(e.message, { error: true });
      if (e.status === 409 || e.status === 404) renderRoute();
    }
  }

  /* ---------- Google account status (same on every device: it lives on the server) ---------- */
  function googleBadge() {
    const g = S.google;
    if (!g || !g.configured) return '';
    if (g.linked.length) {
      const emails = g.linked.map((x) => esc(x.email)).join(', ');
      return `<a class="acct" href="#/connect" title="Manage Google sign-in"><span class="acct-icon">${I('circle-check')}</span><span class="acct-main"><span class="acct-title">Google linked</span><small>${emails}</small></span></a>`;
    }
    return `<a class="acct off" href="#/connect"><span class="acct-icon">${I('plug')}</span><span class="acct-main"><span class="acct-title">Google not linked</span><small>Link it to sign in AI apps with Google</small></span></a>`;
  }
  function renderGoogle() { const html = googleBadge(); $$('[data-google]').forEach((el) => { el.innerHTML = html; }); }
  async function refreshGoogle() {
    try { const d = await api('/api/oauth-status'); S.google = d.enabled ? { configured: d.configured, linked: d.linked } : null; renderGoogle(); } catch { /* keep the last known state */ }
  }

  /* ---------- AI access (connections) ---------- */
  const modeText = { read: 'Read only', propose: 'Read + propose' };
  const scopeLabel = (s) => (s === '*' ? 'Everything' : pretty(s.split('/').pop()));
  const codeBlock = (label, code) => `<div class="code"><div class="code-head"><span>${esc(label)}</span><button class="icon-btn" data-copy aria-label="Copy ${esc(label)}">${I('copy')}</button></div><pre><code>${esc(code)}</code></pre></div>`;

  async function viewConnect() {
    const main = $('#main');
    const bar = topbar(`<div class="crumbs"><strong>AI access</strong></div><div class="spacer"></div><button class="btn primary" data-act="conn-new">${I('plus')}<span>New key</span></button>`);
    main.innerHTML = bar + `<div class="scroll"><div class="page wide"><p class="muted">Loading…</p></div></div>`;
    let list = [], oa = { enabled: false };
    try {
      [list, oa] = await Promise.all([api('/api/connections').then((r) => r.connections), api('/api/oauth-status')]);
    } catch (e) { if (e.status !== 401) toast(e.message, { error: true }); }
    if (S.route.name !== 'connect') return;
    S.google = oa.enabled ? { configured: oa.configured, linked: oa.linked } : null; renderGoogle();
    S.conns = list;
    const endpoint = location.origin + '/mcp';
    const card = (c) => {
      const expired = c.expiresAt && c.expiresAt < Date.now();
      const via = c.kind === 'oauth' ? 'Signed in' : (c.expiresAt ? (expired ? 'Key expired' : `Key expires ${new Date(c.expiresAt).toLocaleDateString(undefined, { day: 'numeric', month: 'short' })}`) : 'Key, no expiry');
      return `<li class="conn${expired ? ' off' : ''}"><div class="conn-top"><span class="conn-icon">${I(c.kind === 'oauth' ? 'plug' : c.mode === 'propose' ? 'shield-check' : 'eye')}</span><div class="conn-main"><span class="conn-name">${esc(c.name)}</span><span class="conn-sub">${c.lastUsed ? 'Last used ' + ago(c.lastUsed) : 'Never used'} · ${esc(via)}</span></div></div><div class="chips"><span class="tag strong">${esc(modeText[c.mode])}</span>${c.scope.map((s) => `<span class="tag">${esc(scopeLabel(s))}</span>`).join('')}</div><div class="conn-actions"><button class="btn" data-act="conn-edit" data-id="${esc(c.id)}">${I('pencil')}<span>Edit access</span></button><button class="btn" data-act="conn-revoke" data-id="${esc(c.id)}">Revoke</button></div></li>`;
    };
    let google = '';
    if (oa.enabled) {
      if (!oa.configured) google = `<p class="muted small">Google sign-in is not set up on the server yet. Without it, AI apps sign in with your site password.</p>`;
      else if (!oa.linked.length) google = `<div class="signin-box"><div class="conn-main"><span class="conn-name">Google account</span><span class="conn-sub">Link it so AI apps can sign you in with Google.</span></div><button class="btn primary" data-act="google-link">Link Google account</button></div>`;
      else google = oa.linked.map((g) => `<div class="signin-box"><div class="conn-main"><span class="conn-name">${esc(g.email)}</span><span class="conn-sub">Linked ${ago(g.linkedAt)} · can sign in AI apps and this site</span></div><button class="btn" data-act="google-unlink" data-sub="${esc(g.sub)}">Unlink</button></div>`).join('') + (oa.linked.length < 3 ? `<button class="linkish" data-act="google-link">Link another Google account</button>` : '');
    }
    main.innerHTML = bar + `
      <div class="scroll"><div class="page wide">
        <header class="hero"><h1>AI access</h1><p class="muted">Connect other AIs (Gemini, Grok, ChatGPT, Claude, an assistant app) to your brain. ${oa.enabled ? 'The easy way: in the AI app, add a custom MCP server with the address below and choose to sign in. You approve it once, and pick which folders it may see.' : 'Create a key and give it, with the address below, to the AI app.'} Anything an AI wants to change waits in your Inbox until you approve it.</p></header>
        ${codeBlock('Server address', endpoint)}
        ${oa.enabled ? `<section><h2>Sign in with Google</h2>${google}</section>` : ''}
        ${list.length ? `<section><h2>Connections<span class="count">${list.length}</span></h2><ul class="conns">${list.map(card).join('')}</ul></section>` : '<p class="empty">No connections yet. Add the address above in an AI app and sign in, or make a key with New key.</p>'}
      </div></div>`;
  }

  function newConnectionDialog(existing) {
    const edit = !!existing;
    const dirs = topDirs();
    const pre = edit ? existing.scope : (S.scope ? [S.scope] : []);
    const m = modal(`<form><h2>${edit ? 'Edit access' : 'New key'}</h2>
      ${edit && existing.kind === 'oauth' ? `<p class="muted">${esc(existing.name)} signed in with OAuth. Changes apply right away, no new sign-in needed.</p>` : `<label class="field"><span>Name</span><input name="name" placeholder="e.g. Gemini ideas" maxlength="40" autocomplete="off" spellcheck="false" value="${edit ? esc(existing.name) : ''}"></label>`}
      <div class="field"><span>What can it see?</span><div class="chips" id="cn-scope"><button type="button" class="chip" data-s="*">Everything</button>${dirs.map((d) => `<button type="button" class="chip" data-s="${esc(d.p)}">${esc(pretty(d.name || basename(d.p)))}</button>`).join('')}</div></div>
      <div class="field"><span>What may it do?</span><div class="chips" id="cn-mode"><button type="button" class="chip" data-m="read">Read only</button><button type="button" class="chip" data-m="propose">Read + propose changes</button></div><small class="muted">Proposed changes are never written until you approve them in the Inbox.</small></div>
      ${edit ? '' : `<label class="field"><span>Expires</span><select name="exp"><option value="">Never</option><option value="1">In 1 day</option><option value="7">In 7 days</option><option value="30">In 30 days</option><option value="90">In 90 days</option></select></label>`}
      <p class="err" hidden></p>
      <div class="actions"><button type="button" class="btn" data-x>Cancel</button><button class="btn primary">${edit ? 'Save' : 'Create'}</button></div></form>`);
    const sel = new Set(pre);
    let mode = edit ? existing.mode : 'propose';
    const paint = () => {
      $$('#cn-scope .chip', m.el).forEach((c) => c.classList.toggle('on', sel.has(c.dataset.s)));
      $$('#cn-mode .chip', m.el).forEach((c) => c.classList.toggle('on', c.dataset.m === mode));
    };
    paint();
    $('#cn-scope', m.el).addEventListener('click', (e) => {
      const b = e.target.closest('.chip');
      if (!b) return;
      const s = b.dataset.s;
      if (s === '*') { const was = sel.has('*'); sel.clear(); if (!was) sel.add('*'); }
      else { sel.delete('*'); if (sel.has(s)) sel.delete(s); else sel.add(s); }
      paint();
    });
    $('#cn-mode', m.el).addEventListener('click', (e) => {
      const b = e.target.closest('.chip');
      if (!b) return;
      mode = b.dataset.m;
      paint();
    });
    $('[data-x]', m.el).onclick = () => m.close();
    $('form', m.el).onsubmit = async (e) => {
      e.preventDefault();
      const err = $('.err', m.el);
      const nameEl = $('[name=name]', m.el);
      const name = nameEl ? nameEl.value.trim() : '';
      if (nameEl && !name) { err.hidden = false; err.textContent = 'Give the connection a name.'; return; }
      if (!sel.size) { err.hidden = false; err.textContent = 'Pick at least one folder, or Everything.'; return; }
      try {
        if (edit) {
          await api('/api/connections/update', { method: 'POST', body: { id: existing.id, mode, scope: [...sel], ...(nameEl ? { name } : {}) } });
          m.close(); toast('Access updated');
          if (S.route.name === 'connect') renderRoute();
        } else {
          const exp = $('[name=exp]', m.el).value;
          const r = await api('/api/connections', { method: 'POST', body: { name, mode, scope: [...sel], expiresInDays: exp ? Number(exp) : null } });
          m.close();
          showToken(r);
          if (S.route.name === 'connect') renderRoute();
        }
      } catch (er) { err.hidden = false; err.textContent = er.message; }
    };
  }

  function showToken({ token, connection }) {
    const url = location.origin + '/mcp';
    const gemini = JSON.stringify({ mcpServers: { brain: { httpUrl: url, headers: { Authorization: 'Bearer ' + token } } } }, null, 2);
    const claude = `claude mcp add --transport http brain ${url} --header "Authorization: Bearer ${token}"`;
    const m = modal(`<h2>${esc(connection.name)} is ready</h2>
      <div class="note-card warn">${I('key-round')}<span>Copy the key now. It is shown only once and cannot be recovered; if you lose it, revoke the connection and make a new one.</span></div>
      ${codeBlock('Key', token)}
      ${codeBlock('Server address', url)}
      <p class="muted small">Send the key in an <b>Authorization: Bearer</b> header. For apps that only accept a single address and cannot send headers, use the address below instead (the key is part of it, so keep it private).</p>
      ${codeBlock('Address with key', url + '/' + token)}
      <details><summary>${I('chevron-right', 'chev')}Gemini CLI settings.json</summary>${codeBlock('settings.json', gemini)}</details>
      <details><summary>${I('chevron-right', 'chev')}Claude Code</summary>${codeBlock('Terminal command', claude)}</details>
      <div class="actions"><button class="btn primary" data-x>I saved it</button></div>`, 'wide', { sticky: true });
    $('[data-x]', m.el).onclick = () => m.close();
  }

  async function unlinkGoogle(sub) {
    if (!(await confirmDialog({ title: 'Unlink this Google account?', body: 'AI apps and the login page can no longer use it to sign you in. Connections that already exist keep working until you revoke them.', confirm: 'Unlink' }))) return;
    try { await api('/oauth/google/unlink', { method: 'POST', body: { sub } }); toast('Unlinked'); if (S.route.name === 'connect') renderRoute(); } catch (e) { toast(e.message, { error: true }); }
  }

  async function revokeConnection(id, name) {
    if (!(await confirmDialog({ title: `Revoke “${name}”?`, body: 'It stops working immediately and has to ask for access again. Anything it already proposed stays in your Inbox.', confirm: 'Revoke' }))) return;
    try { await api('/api/connections/revoke', { method: 'POST', body: { id } }); toast('Revoked'); if (S.route.name === 'connect') renderRoute(); } catch (e) { toast(e.message, { error: true }); }
  }

  /* ---------- graph ---------- */
  function graphLabel(p) {
    const t = titleOf(p);
    const same = S.notes.filter((n) => titleOf(n.p).toLowerCase() === t.toLowerCase()).length > 1;
    return same ? `${pretty(p.split('/')[0])} · ${t}` : t;
  }
  // Leaving the graph (open a note) and coming back keeps the same zoom and place.
  function saveGraphView() {
    const cam = S.graph && S.graph.getCamera && S.graph.getCamera();
    if (cam) S.graphView = { is3d: !!$('#graph .graph3d'), cam, here: $('.graph-legend-item.here')?.dataset.key };
  }
  async function viewGraph() {
    if (S.graph) { try { S.graph.destroy(); } catch (e) { /* already gone */ } S.graph = null; }   // re-render (2D <-> 3D): free the old graph and its toolbar first
    const main = $('#main');
    main.innerHTML = topbar(`<div class="crumbs"><strong>Graph</strong></div>`) + `<div class="graph" id="graph"></div>`;
    try {
      const d = await api('/api/graph');
      if (S.route.name !== 'graph') return;
      const nodes = d.nodes.filter((n) => inScope(n.p) && !n.p.startsWith('00_System/_templates'));
      const set = new Set(nodes.map((n) => n.p));
      const edges = d.edges.filter(([a, b]) => set.has(a) && set.has(b));
      if (!nodes.length) { $('#graph').innerHTML = '<p class="empty">No notes to draw yet.</p>'; return; }
      // The toolbar/legend/card layer (GraphColors.ui) talks to the graph through its method API; the graph reports back through onChange.
      let is3d = !!(S.graph3d && window.Graph3D);
      let gui = null, lastState = null;
      const onChange = (st) => { lastState = st; if (gui) gui.update(st); };
      const current = S.note && S.note.p;
      const mountOpts = { nodes, edges, current, label: graphLabel, onOpen: (p) => go(noteHash(p)), onChange };
      let g;
      try { g = (is3d ? Graph3D : Graph).mount($('#graph'), mountOpts); }
      catch (e) {
        if (!is3d) throw e;
        // No WebGL (or 3D failed): fall back to the 2D graph instead of leaving an empty screen.
        is3d = false; $('#graph').textContent = '';
        toast('3D is not available on this device, showing the 2D graph.', { error: true });
        g = Graph.mount($('#graph'), mountOpts);
      }
      S.graph = g;
      const back = S.graphView;
      if (back && back.is3d === is3d) g.setCamera(back.cam);
      if (window.GraphColors && GraphColors.ui) {
        gui = GraphColors.ui($('#graph'), g, { nodes, edges, current, label: graphLabel, is3d, onOpen: (p) => go(noteHash(p)), onToggle3d: () => { S.graph3d = !S.graph3d; store.set('graph3d', S.graph3d); renderRoute(); } });
        if (lastState) gui.update(lastState);
        if (back && back.here !== undefined) for (const x of document.querySelectorAll('.graph-legend-item')) x.classList.toggle('here', x.dataset.key === back.here);
        const destroy = g.destroy;
        g.destroy = function () { gui.destroy(); return destroy && destroy.apply(this, arguments); };
      }
    } catch (e) { toast(e.message, { error: true }); }
  }

  /* ---------- note view ---------- */
  const noteTopbar = (n, edit) => topbar(`<div class="crumbs"><strong class="fade-title${edit ? ' on' : ''}">${esc(titleOf(n.p))}</strong></div>
      <span class="status" id="status" role="status"></span>
      <div class="seg" role="tablist" data-mode="${edit ? 'edit' : 'read'}" aria-label="Mode"><span class="thumb"></span><button role="tab" aria-selected="${!edit}" data-act="mode-read">${I('eye')}<span>Read</span></button><button role="tab" aria-selected="${edit}" data-act="mode-edit">${I('pencil')}<span>Edit</span></button></div>
      <button class="icon-btn only-docked" data-act="panel" aria-label="Details" title="Details">${I('panel-right')}</button>
      <button class="icon-btn" data-act="note-menu" aria-label="Note actions">${I('ellipsis')}</button>`);

  async function openNote(p, route) {
    const edit = !!route.edit;
    if (!S.note || S.note.p !== p || route.reload) {
      try {
        const d = await api('/api/note?path=' + encodeURIComponent(p));
        S.note = { p, m: d.m, text: d.content, draft: d.content, dirty: false, saving: false };
      } catch (e) {
        if (e.status === 404) {
          S.note = null;
          $('#main').innerHTML = topbar(`<div class="crumbs"><strong>Not found</strong></div>`) + `<div class="scroll"><div class="page"><p class="empty">There is no note at “${esc(p)}”. It may have been moved or deleted.</p><p><a class="btn" href="#/">Go home</a></p></div></div>`;
        } else if (e.status !== 401) toast(e.message, { error: true });
        return;
      }
      S.backlinks = [];
      loadBacklinks(p);
    }
    S.recent = [p].concat(S.recent.filter((x) => x !== p)).slice(0, 12);
    store.set('recent', S.recent);
    revealInTree(p);
    document.title = titleOf(p) + ' · Brain';
    if (edit) viewEdit(); else viewRead(route.h);
  }
  async function reloadCurrentNote(keepScroll) {
    if (!S.note) return;
    const sc = $('.scroll'); const top = sc ? sc.scrollTop : 0;
    const route = { ...S.route, reload: true };
    await openNote(S.note.p, route);
    if (keepScroll && $('.scroll')) $('.scroll').scrollTop = top;
    renderPanel();
  }
  async function loadBacklinks(p) {
    try {
      const d = await api('/api/backlinks?path=' + encodeURIComponent(p));
      if (S.note && S.note.p === p) { S.backlinks = d.backlinks; renderPanel(); renderRelated(); }
    } catch { /* ignore */ }
  }

  // A trip note told day by day ("### Dag 1, zaterdag 19 december: de rit") becomes a timeline: one block per day on a rail.
  const DAY_RE = /^(dag|day)\s+(\d+)\s*[,:.\-–]?\s*(.*)$/i;
  function buildTimeline(md) {
    const heads = $$('h3', md).filter((h) => h.parentElement === md && DAY_RE.test(h.textContent.trim()));
    if (!heads.length) return;
    md.classList.add('has-timeline');
    heads.forEach((h) => {
      const m = DAY_RE.exec(h.textContent.trim());
      const word = m[1][0].toUpperCase() + m[1].slice(1).toLowerCase();
      const rest = m[3].trim();
      let date = '', title = rest;
      const c = rest.indexOf(':');
      if (c > 0) { date = rest.slice(0, c).trim(); title = rest.slice(c + 1).trim(); } else if (/\d/.test(rest)) { date = rest; title = ''; }
      const day = document.createElement('section');
      day.className = 'day';
      const head = document.createElement('div');
      head.className = 'day-head';
      head.innerHTML = `<span class="day-badge">${esc(word)} ${esc(m[2])}</span>${date ? `<span class="day-date">${esc(date)}</span>` : ''}`;
      h.textContent = title || `${word} ${m[2]}`;
      h.classList.add('day-title');
      const nodes = [];
      for (let n = h.nextElementSibling; n && !/^H[12]$/.test(n.tagName) && !(n.tagName === 'H3' && heads.includes(n)); n = n.nextElementSibling) nodes.push(n);
      h.before(day);
      day.append(head, h, ...nodes);
    });
  }
  const coverFor = (p) => (areaKey(p) === '06' && p.split('/').length === 3 ? firstImageUnder(dirname(p)) : null);

  function viewRead(heading) {
    const n = S.note, main = $('#main');
    const fm = MD.parseFrontmatter(n.text);
    let body = fm.body;
    const dup = /^\s*#[ \t]+(.+?)[ \t]*#*[ \t]*(?:\n|$)/.exec(body);
    if (dup && dup[1].trim().toLowerCase() === titleOf(n.p).toLowerCase()) body = body.slice(dup[0].length);
    const html = MD.render(body, { resolve: S.resolve, attach: S.attachResolve, exists: (x) => S.byPath.has(x), dir: dirname(n.p) });
    const props = fm.props ? Object.entries(fm.props).filter(([k, v]) => !/^tags?$/i.test(k) && v.join('').trim()).slice(0, 8) : [];
    const words = (body.match(/[\p{L}\p{N}'’-]+/gu) || []).length;
    const meta = props.map(([k, v]) => `<span class="prop"><b>${esc(k)}</b>${esc(v.join(', '))}</span>`).join('')
      + fm.tags.map((t) => `<a class="tag" href="#/search/${encodeURIComponent('#' + t)}">#${esc(t)}</a>`).join('');
    main.innerHTML = noteTopbar(n, false) + `<div class="scroll" id="scroll"><article class="page" data-area="${areaKey(n.p)}">${trail(n.p)}<h1 class="title">${esc(titleOf(n.p))}</h1>${meta ? `<div class="meta">${meta}</div>` : ''}<p class="byline">${words} words · ${Math.max(1, Math.round(words / 200))} min read · edited ${ago(n.m)}</p>${coverFor(n.p) ? `<img class="note-cover" src="${rawUrl(coverFor(n.p).p)}" alt="" decoding="async">` : ''}<div id="toc-slot"></div><div class="md" id="md">${body.trim() ? html : '<p class="empty">This note is empty. Press Edit to start writing.</p>'}</div><div class="related inline-only" id="related"></div></article></div>`;
    S.outline = MD.enhance($('#md'), toggleTaskAt);
    buildTimeline($('#md'));
    $$('#md img').forEach((im) => { if (!im.closest('a')) im.classList.add('zoomable'); im.addEventListener('error', () => im.classList.add('broken'), { once: true }); });
    const real = S.outline.filter((o) => o.level > 1 || S.outline.length > 1);
    if (real.length >= 3) $('#toc-slot').innerHTML = `<details class="toc inline-only"><summary>${I('list')}<span>On this page</span><span class="count">${real.length}</span>${I('chevron-right', 'chev')}</summary><ul class="outline">${S.outline.map((o, i) => `<li><button data-outline="${i}" class="lvl${o.level}">${esc(o.text)}</button></li>`).join('')}</ul></details>`;
    renderRelated();
    const sc = $('#scroll'), ft = $('.fade-title');
    if (sc && ft) sc.addEventListener('scroll', () => ft.classList.toggle('on', sc.scrollTop > 70), { passive: true });
    if (heading) {
      const h = S.outline.find((o) => o.text.toLowerCase() === heading.toLowerCase());
      if (h) h.el.scrollIntoView({ block: 'start' });
    }
    setStatus();
  }

  // "Linked notes": what this note links to and which notes link here (shown inline where the side panel is not docked)
  function renderRelated() {
    const el = $('#related');
    if (!el || S.route.name !== 'note' || S.route.edit) return;
    const prev = $('details.rel', el);
    const wasOpen = prev ? prev.open : !narrow();
    const seen = new Set();
    const out = $$('#md a.wikilink:not(.missing)').map((a) => { const h = a.getAttribute('href'); const m = /^#\/n\/([^?]+)/.exec(h || ''); let p = ''; try { p = m ? decodeURIComponent(m[1]) : ''; } catch { /* ignore */ } return p; })
      .filter((p) => p && p !== S.note.p && S.byPath.has(p) && !seen.has(p) && seen.add(p));
    const back = S.backlinks;
    if (!out.length && !back.length) { el.innerHTML = ''; return; }
    const chipLink = (p) => `<a class="link-pill" data-area="${areaKey(p)}" href="${noteHash(p)}">${dotFor(p)}<span>${esc(titleOf(p))}</span></a>`;
    el.innerHTML = `<details class="rel"${wasOpen ? ' open' : ''}><summary>${I('link')}<span>Linked notes</span><span class="count">${out.length + back.length}</span>${I('chevron-right', 'chev')}</summary>
      ${out.length ? `<h3>Links to</h3><div class="pills">${out.map(chipLink).join('')}</div>` : ''}
      ${back.length ? `<h3>Mentioned in</h3><ul class="mentions">${back.map((b) => `<li><a href="${noteHash(b.p)}">${dotFor(b.p)}<span class="mn"><span class="item-title">${esc(titleOf(b.p))}</span>${b.lines.slice(0, 2).map((l) => `<span class="item-sub">${esc(cleanSnip(l))}</span>`).join('')}</span></a></li>`).join('')}</ul>` : ''}
    </details>`;
  }

  async function toggleTaskAt(i, checked) {
    const n = S.note;
    const next = MD.toggleTask(n.draft, i, checked);
    if (next == null) return;
    n.draft = next; n.dirty = n.draft !== n.text;
    await save();
  }

  function setStatus(msg, error) {
    const el = $('#status');
    if (!el) return;
    const n = S.note;
    const text = msg || (n && n.dirty ? 'Editing…' : '');
    el.textContent = text;
    el.classList.toggle('error', !!error);
    el.classList.toggle('on', !!text);
  }

  /* ---------- editing ---------- */
  let saveTimer = 0, conflict = null;
  async function save({ force = false, keepalive = false } = {}) {
    const n = S.note;
    if (!n || (!n.dirty && !force)) return true;
    if (n.saving) { n.again = true; return false; }
    n.saving = true; setStatus('Saving…');
    const content = n.draft;
    try {
      const r = await api('/api/note', { method: 'PUT', body: { path: n.p, content, base: n.m, force }, keepalive });
      n.m = r.m; n.text = content; n.dirty = n.draft !== n.text;
      conflict = null; hideBanner();
      setStatus(n.dirty ? 'Editing…' : 'Saved');
      if (!n.dirty) setTimeout(() => { if (S.note === n && !n.dirty) setStatus(); }, 1800);
      return true;
    } catch (e) {
      if (e.status === 409 && e.data && e.data.conflict && !$('.editor')) {
        n.m = e.data.m; n.text = n.draft = e.data.content; n.dirty = false;
        toast('This note changed elsewhere, so your change was not applied.', { error: true });
        viewRead();
      } else if (e.status === 409 && e.data && e.data.conflict) { conflict = e.data; showBanner(); setStatus('Not saved', true); }
      else if (e.status !== 401) { setStatus('Not saved', true); toast(e.message, { error: true }); }
      return false;
    } finally {
      n.saving = false;
      if (n.again) { n.again = false; save(); }
    }
  }
  async function flush() {
    clearTimeout(saveTimer);
    if (S.note && S.note.dirty && !conflict) await save();
  }
  function showBanner() {
    const ed = $('.editor');
    if (!ed || $('.banner', ed)) return;
    const b = document.createElement('div');
    b.className = 'banner';
    b.innerHTML = `${I('triangle-alert')}<span>This note changed somewhere else.</span><button class="btn" data-act="use-theirs">Load theirs</button><button class="btn primary" data-act="keep-mine">Keep mine</button>`;
    ed.prepend(b);
  }
  function hideBanner() { const b = $('.banner'); if (b) b.remove(); }

  function viewEdit() {
    const n = S.note, main = $('#main');
    main.innerHTML = noteTopbar(n, true) + `<div class="editor"><textarea id="ta" spellcheck="true" aria-label="Note text" placeholder="Start writing…"></textarea><div class="ac" id="ac" hidden></div></div>
      <div class="etools" role="toolbar" aria-label="Formatting">
        <button data-fmt="heading" aria-label="Heading">${I('heading')}</button><button data-fmt="bold" aria-label="Bold">${I('bold')}</button><button data-fmt="italic" aria-label="Italic">${I('italic')}</button>
        <button data-fmt="list" aria-label="Bullet list">${I('list')}</button><button data-fmt="task" aria-label="Checklist">${I('list-checks')}</button><button data-fmt="quote" aria-label="Quote">${I('quote')}</button>
        <button data-fmt="code" aria-label="Code">${I('code')}</button><button data-fmt="link" aria-label="Link">${I('link')}</button><button data-fmt="wiki" aria-label="Link to note">${I('brackets')}</button>
      </div>`;
    const ta = $('#ta');
    ta.value = n.draft;
    bindEditor(ta);
    if (conflict) showBanner();
    setStatus();
    if (!narrow() || !n.draft.trim()) ta.focus({ preventScroll: true });
  }

  let applying = false;
  function replaceRange(ta, s, e, text) {
    ta.focus();
    ta.setSelectionRange(s, e);
    applying = true;
    let done = false;
    try { done = text !== '' && document.execCommand('insertText', false, text); } catch { done = false; }
    if (!done) {
      if (text === '' && s !== e && document.execCommand('delete')) { applying = false; return; }
      ta.setRangeText(text, s, e, 'end');
      ta.dispatchEvent(new Event('input', { bubbles: true }));
    }
    applying = false;
  }
  function lineBounds(ta) {
    const v = ta.value;
    const s = v.lastIndexOf('\n', ta.selectionStart - 1) + 1;
    let e = v.indexOf('\n', ta.selectionEnd);
    if (e < 0) e = v.length;
    return [s, e];
  }
  function format(ta, kind) {
    const v = ta.value, a = ta.selectionStart, b = ta.selectionEnd;
    if (kind === 'bold' || kind === 'italic' || kind === 'code') {
      const m = kind === 'bold' ? '**' : kind === 'italic' ? '*' : '`';
      const sel = v.slice(a, b);
      if (sel.length >= m.length * 2 && sel.startsWith(m) && sel.endsWith(m)) { replaceRange(ta, a, b, sel.slice(m.length, -m.length)); ta.setSelectionRange(a, b - m.length * 2); }
      else { replaceRange(ta, a, b, m + sel + m); ta.setSelectionRange(a + m.length, b + m.length); }
    } else if (kind === 'link') {
      const sel = v.slice(a, b);
      replaceRange(ta, a, b, `[${sel || 'text'}](url)`);
      const st = a + 1; ta.setSelectionRange(st, st + (sel || 'text').length);
    } else if (kind === 'wiki') {
      const sel = v.slice(a, b);
      replaceRange(ta, a, b, `[[${sel}]]`);
      ta.setSelectionRange(a + 2, a + 2 + sel.length);
      updateAutocomplete(ta);
    } else {
      const [s, e] = lineBounds(ta);
      const lines = v.slice(s, e).split('\n');
      let out;
      if (kind === 'heading') {
        out = lines.map((l) => { const m = /^(#{1,6})\s+/.exec(l); const lvl = m ? m[1].length : 0; const base = l.replace(/^#{1,6}\s+/, ''); return lvl >= 3 ? base : '#'.repeat(lvl + 1) + ' ' + base; });
      } else {
        const re = kind === 'list' ? /^(\s*)[-*+]\s+(?!\[[ xX]\])/ : kind === 'task' ? /^(\s*)[-*+]\s+\[[ xX]\]\s+/ : /^(\s*)>\s?/;
        const pre = kind === 'list' ? '- ' : kind === 'task' ? '- [ ] ' : '> ';
        const all = lines.every((l) => re.test(l));
        out = lines.map((l) => (all ? l.replace(re, '$1') : re.test(l) ? l : l.replace(/^(\s*)(?:[-*+]\s+(?:\[[ xX]\]\s+)?|>\s?)?/, '$1' + pre)));
      }
      replaceRange(ta, s, e, out.join('\n'));
      ta.setSelectionRange(s, s + out.join('\n').length);
    }
  }

  let acState = null;
  function updateAutocomplete(ta) {
    const ac = $('#ac');
    if (!ac) return;
    const before = ta.value.slice(0, ta.selectionStart);
    const m = /\[\[([^\]\n|#]*)$/.exec(before);
    if (!m) { acState = null; ac.hidden = true; return; }
    const q = m[1].trim().toLowerCase();
    const hits = S.notes
      .map((n) => ({ n, s: q ? fuzzy(q, titleOf(n.p)) * 2 + 1 : 1 - n.m / 1e13 }))
      .filter((x) => x.s >= 0 && x.n.p !== S.note.p)
      .sort((a, b) => b.s - a.s).slice(0, 6);
    if (!hits.length) { acState = null; ac.hidden = true; return; }
    acState = { start: ta.selectionStart - m[1].length, items: hits.map((h) => h.n.p), sel: 0 };
    renderAc();
  }
  function renderAc() {
    const ac = $('#ac');
    ac.hidden = false;
    ac.innerHTML = acState.items.map((p, i) => `<button class="ac-item${i === acState.sel ? ' on' : ''}" data-i="${i}">${I('file-text')}<span>${esc(titleOf(p))}</span><small>${esc(dirname(p))}</small></button>`).join('');
  }
  function acPick(ta, i) {
    const p = acState.items[i];
    const unique = S.notes.filter((n) => titleOf(n.p).toLowerCase() === titleOf(p).toLowerCase()).length === 1;
    const target = unique ? titleOf(p) : noExt(p);
    let end = ta.selectionStart;
    if (ta.value.slice(end, end + 2) === ']]') end += 2;
    replaceRange(ta, acState.start, end, target + ']]');
    acState = null; $('#ac').hidden = true;
  }

  function bindEditor(ta) {
    ta.addEventListener('input', () => {
      const n = S.note;
      n.draft = ta.value; n.dirty = n.draft !== n.text;
      setStatus();
      clearTimeout(saveTimer);
      if (!conflict) saveTimer = setTimeout(() => save(), 700);
      updateAutocomplete(ta);
    });
    ta.addEventListener('click', () => updateAutocomplete(ta));
    ta.addEventListener('blur', () => { setTimeout(() => { const ac = $('#ac'); if (ac && !ac.matches(':hover')) { ac.hidden = true; acState = null; } }, 150); flush(); });
    ta.addEventListener('beforeinput', (e) => {
      if (applying || (e.inputType !== 'insertParagraph' && e.inputType !== 'insertLineBreak')) return;
      if (acState) { e.preventDefault(); acPick(ta, acState.sel); return; }
      if (ta.selectionStart !== ta.selectionEnd) return;
      const [s] = lineBounds(ta);
      const line = ta.value.slice(s, ta.selectionStart);
      const m = /^(\s*)([-*+]|\d+[.)])(\s+)(\[[ xX]\]\s+)?(.*)$/.exec(line);
      if (!m) return;
      e.preventDefault();
      if (!m[5] && !m[4]) { replaceRange(ta, s, ta.selectionStart, m[1]); return; }
      const marker = /\d/.test(m[2]) ? `${parseInt(m[2], 10) + 1}${m[2].slice(-1)}` : m[2];
      replaceRange(ta, ta.selectionStart, ta.selectionEnd, `\n${m[1]}${marker}${m[3]}${m[4] ? '[ ] ' : ''}`);
    });
    ta.addEventListener('keydown', (e) => {
      if (acState && ['ArrowDown', 'ArrowUp', 'Tab', 'Escape'].includes(e.key)) {
        e.preventDefault();
        if (e.key === 'ArrowDown') acState.sel = (acState.sel + 1) % acState.items.length;
        else if (e.key === 'ArrowUp') acState.sel = (acState.sel - 1 + acState.items.length) % acState.items.length;
        else if (e.key === 'Tab') { acPick(ta, acState.sel); return; } else { acState = null; $('#ac').hidden = true; return; }
        renderAc(); return;
      }
      if (e.key === 'Tab') {
        e.preventDefault();
        const [s, en] = lineBounds(ta);
        const lines = ta.value.slice(s, en).split('\n');
        const out = lines.map((l) => (e.shiftKey ? l.replace(/^( {1,2}|\t)/, '') : '  ' + l));
        if (ta.selectionStart === ta.selectionEnd && !e.shiftKey) replaceRange(ta, ta.selectionStart, ta.selectionEnd, '  ');
        else { replaceRange(ta, s, en, out.join('\n')); ta.setSelectionRange(s, s + out.join('\n').length); }
        return;
      }
      if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey) {
        const k = e.key.toLowerCase();
        if (k === 'b') { e.preventDefault(); format(ta, 'bold'); } else if (k === 'i') { e.preventDefault(); format(ta, 'italic'); } else if (k === 'k') { e.preventDefault(); openPalette(); }
      }
    });
    $('#ac').addEventListener('pointerdown', (e) => {
      e.preventDefault();
      const b = e.target.closest('.ac-item');
      if (b && acState) acPick(ta, Number(b.dataset.i));
    });
    $('.etools').addEventListener('pointerdown', (e) => {
      const b = e.target.closest('[data-fmt]');
      if (!b) return;
      e.preventDefault();
      format(ta, b.dataset.fmt);
    });
  }

  /* ---------- panel ---------- */
  const cleanSnip = (l) => l.replace(/\[\[([^\]|#]+)(?:#[^\]|]*)?(?:\|([^\]]+))?\]\]/g, (m, t, a) => a || t.split('/').pop()).replace(/\[([^\]]*)\]\([^)]*\)/g, '$1').replace(/[*_`]/g, '').replace(/^[-*>#!\s]+/, '').trim();
  function renderPanel() {
    const el = $('#panel');
    if (!el) return;
    const shell = $('#shell');
    const n = S.note;
    shell.classList.toggle('no-panel', S.route.name !== 'note' || !n);
    if (S.route.name !== 'note' || !n) { el.innerHTML = ''; return; }
    const fm = MD.parseFrontmatter(n.draft);
    const words = (fm.body.match(/[\p{L}\p{N}'’-]+/gu) || []).length;
    const props = fm.props ? Object.entries(fm.props).filter(([k]) => k !== 'tags') : [];
    el.innerHTML = `
      <div class="panel-head"><h2>Details</h2><button class="icon-btn" data-act="panel" aria-label="Close details">${I('x')}</button></div>
      ${!S.route.edit && S.outline.length ? `<section><h3>Outline</h3><ul class="outline">${S.outline.map((o, i) => `<li><button data-outline="${i}" class="lvl${o.level}">${esc(o.text)}</button></li>`).join('')}</ul></section>` : ''}
      <section><h3>Linked mentions<span class="count">${S.backlinks.length}</span></h3>${S.backlinks.length ? `<ul class="mentions">${S.backlinks.map((b) => `<li><a href="${noteHash(b.p)}"><span class="item-title">${esc(titleOf(b.p))}</span>${b.lines.map((l) => `<span class="item-sub">${esc(cleanSnip(l))}</span>`).join('')}</a></li>`).join('')}</ul>` : '<p class="muted small">No other note links here yet.</p>'}</section>
      <section><h3>Info</h3><dl class="props"><dt>Words</dt><dd>${words}</dd><dt>Modified</dt><dd>${ago(n.m)}</dd><dt>Path</dt><dd class="wrap">${esc(n.p)}</dd></dl></section>`;
  }

  /* ---------- command palette ---------- */
  function fuzzy(q, s) {
    q = q.toLowerCase(); s = s.toLowerCase();
    let qi = 0, score = 0, last = -2;
    for (let i = 0; i < s.length && qi < q.length; i++) {
      if (s[i] === q[qi]) { score += (i === last + 1 ? 3 : 1) + (i === 0 || ' /_-'.includes(s[i - 1]) ? 2 : 0); last = i; qi++; }
    }
    return qi === q.length ? score - s.length * 0.01 : -1;
  }
  function matchNote(q, n) {
    const title = titleOf(n.p), path = n.p.toLowerCase();
    let total = 0;
    for (const t of q.toLowerCase().split(/\s+/).filter(Boolean)) {
      const ts = fuzzy(t, title);
      if (ts >= 0) total += ts * 2 + 1;
      else if (path.includes(t)) total += 1;
      else return -1;
    }
    return total;
  }
  function openPalette(initial = '') {
    if (layers.some((l) => l.isPalette)) return;
    const m = modal(`<div class="pal"><div class="pal-input">${I('search')}<input id="pq" type="search" placeholder="Search notes, or jump to a note…" autocomplete="off" spellcheck="false" aria-label="Search"><button class="icon-btn" data-pal-close aria-label="Close search">${I('x')}</button></div><div class="pal-list" id="pl" role="listbox"></div></div>`, 'palette');
    m.isPalette = true;
    const input = $('#pq', m.el), list = $('#pl', m.el);
    input.value = initial;
    $('[data-pal-close]', m.el).onclick = () => m.close();
    let items = [], sel = 0, token = 0, content = [];
    const actions = [
      { type: 'action', icon: 'file-plus', title: 'New note', run: () => newNoteDialog() },
      { type: 'action', icon: 'house', title: 'Home', run: () => go('#/') },
      { type: 'action', icon: 'inbox', title: 'Inbox', run: () => go('#/inbox') },
      { type: 'action', icon: 'network', title: 'Graph view', run: () => go('#/graph') },
    ];
    const hl = (t, q) => {
      const i = q ? t.toLowerCase().indexOf(q.toLowerCase()) : -1;
      return i < 0 ? esc(t) : `${esc(t.slice(0, i))}<mark>${esc(t.slice(i, i + q.length))}</mark>${esc(t.slice(i + q.length))}`;
    };
    function build() {
      const q = input.value.trim();
      const pool = S.notes.filter((n) => !isTemplate(n.p));
      let notes;
      if (!q) notes = S.recent.map((p) => S.byPath.get(p)).filter(Boolean).slice(0, 6).concat(pool.slice().sort((a, b) => b.m - a.m).slice(0, 6)).filter((n, i, a) => a.findIndex((x) => x.p === n.p) === i).slice(0, 8);
      else notes = pool.map((n) => ({ n, s: matchNote(q.replace(/^#/, ''), n) })).filter((x) => x.s >= 0).sort((a, b) => b.s - a.s).slice(0, 10).map((x) => x.n);
      items = [];
      for (const n of notes) { const c = content.find((r) => r.p === n.p); items.push({ type: 'note', icon: 'file-text', p: n.p, title: titleOf(n.p), sub: prettyPath(dirname(n.p)), snip: c && c.snippets[0] && c.snippets[0].text }); }
      if (q) for (const r of content) if (!isTemplate(r.p) && !items.some((i) => i.p === r.p)) items.push({ type: 'content', icon: 'file-text', p: r.p, title: titleOf(r.p), sub: prettyPath(dirname(r.p)), snip: r.snippets[0] && r.snippets[0].text });
      if (!q) items = items.concat(actions);
      else items.push({ type: 'action', icon: 'file-plus', title: `Create “${q.replace(/^#/, '')}”`, run: () => newNoteDialog({ name: q.replace(/^#/, '') }) });
      sel = Math.min(sel, items.length - 1);
      draw(q);
    }
    function draw(q) {
      let last = '';
      list.innerHTML = items.map((it, i) => {
        const head = it.type !== last ? `<div class="pal-h">${it.type === 'note' ? (q ? 'Notes' : 'Recent') : it.type === 'content' ? 'In note text' : 'Actions'}</div>` : '';
        last = it.type;
        return `${head}<button class="pal-item${i === sel ? ' on' : ''}" role="option" data-i="${i}">${it.p ? dotFor(it.p) : I(it.icon)}<span class="pal-main"><span class="pal-title">${hl(it.title, q)}</span>${it.sub ? `<span class="pal-path">${esc(it.sub)}</span>` : ''}${it.snip ? `<span class="pal-sub">${hl(cleanSnip(it.snip), q.replace(/^#/, ''))}</span>` : ''}</span></button>`;
      }).join('') || '<p class="empty">Nothing found.</p>';
      const on = $('.pal-item.on', list);
      if (on) on.scrollIntoView({ block: 'nearest' });
    }
    function choose(i) {
      const it = items[i];
      if (!it) return;
      m.close();
      if (it.run) it.run(); else go(noteHash(it.p));
    }
    let timer = 0;
    input.addEventListener('input', () => {
      sel = 0; build();
      clearTimeout(timer);
      const q = input.value.trim().replace(/^#/, '');
      if (q.length < 2) { content = []; return; }
      timer = setTimeout(async () => {
        const my = ++token;
        try { const d = await api('/api/search?q=' + encodeURIComponent(q)); if (my === token) { content = d.results; build(); } } catch { /* ignore */ }
      }, 180);
    });
    input.addEventListener('keydown', (e) => {
      if (e.key === 'ArrowDown') { e.preventDefault(); sel = Math.min(items.length - 1, sel + 1); draw(input.value.trim()); }
      else if (e.key === 'ArrowUp') { e.preventDefault(); sel = Math.max(0, sel - 1); draw(input.value.trim()); }
      else if (e.key === 'Enter') { e.preventDefault(); choose(sel); }
    });
    list.addEventListener('click', (e) => { const b = e.target.closest('.pal-item'); if (b) choose(Number(b.dataset.i)); });
    list.addEventListener('pointermove', (e) => { const b = e.target.closest('.pal-item'); if (b && Number(b.dataset.i) !== sel) { sel = Number(b.dataset.i); $$('.pal-item', list).forEach((x, i) => x.classList.toggle('on', i === sel)); } });
    build();
    if (initial) input.dispatchEvent(new Event('input'));
  }

  /* ---------- photo viewer (lightbox): arrows / swipe to move, pinch / wheel / double-tap to zoom ---------- */
  function openLightbox(items, start) {
    if (!items.length || layers.some((l) => l.isLightbox)) return;
    const wrap = document.createElement('div');
    wrap.className = 'lb';
    wrap.setAttribute('role', 'dialog');
    wrap.setAttribute('aria-modal', 'true');
    wrap.setAttribute('aria-label', 'Photo viewer');
    const multi = items.length > 1;
    wrap.innerHTML = `<div class="lb-stage"><img class="lb-img" alt="" draggable="false"></div>
      <div class="lb-top"><span class="lb-n"></span><button class="lb-btn" data-lb="close" aria-label="Close photo">${I('x')}</button></div>
      ${multi ? `<button class="lb-btn lb-side prev" data-lb="prev" aria-label="Previous photo">${I('chevron-left')}</button><button class="lb-btn lb-side next" data-lb="next" aria-label="Next photo">${I('chevron-right')}</button>` : ''}
      <div class="lb-cap" aria-live="polite"></div>`;
    document.body.appendChild(wrap);
    const stage = $('.lb-stage', wrap), img = $('.lb-img', wrap), cap = $('.lb-cap', wrap), num = $('.lb-n', wrap);
    const prevFocus = document.activeElement;
    let i = start, s = 1, tx = 0, ty = 0, closed = false;
    const pts = new Map();
    let g = null; // active gesture
    let lastTap = 0, moved = false;
    const clampPan = () => {
      const w = img.clientWidth * s, h = img.clientHeight * s;
      const mx = Math.max(0, (w - stage.clientWidth) / 2), my = Math.max(0, (h - stage.clientHeight) / 2);
      tx = Math.max(-mx, Math.min(mx, tx)); ty = Math.max(-my, Math.min(my, ty));
    };
    const apply = (anim) => { img.classList.toggle('anim', !!anim && motion() > 0); img.style.transform = `translate(${tx}px, ${ty}px) scale(${s})`; wrap.classList.toggle('zoomed', s > 1.01); };
    const show = (n) => {
      i = (n + items.length) % items.length;
      s = 1; tx = 0; ty = 0; apply();
      img.classList.remove('ready');
      img.onload = () => img.classList.add('ready');
      img.src = items[i].src;
      if (img.complete) img.classList.add('ready');
      img.alt = items[i].cap || '';
      cap.textContent = items[i].cap || '';
      cap.hidden = !items[i].cap;
      num.textContent = multi ? `${i + 1} / ${items.length}` : '';
      for (const d of [1, -1]) { if (multi) { const pre = new Image(); pre.src = items[(i + d + items.length) % items.length].src; } }
    };
    const zoomAt = (ns, cx, cy) => {
      ns = Math.max(1, Math.min(6, ns));
      const r = stage.getBoundingClientRect();
      const px = cx - (r.left + r.width / 2), py = cy - (r.top + r.height / 2);
      tx = px - (px - tx) * (ns / s); ty = py - (py - ty) * (ns / s); s = ns;
      if (s <= 1.01) { s = 1; tx = 0; ty = 0; } else clampPan();
      apply(true);
    };
    let sliding = false;
    const slide = (n, dir) => {
      if (!multi) return;
      if (motion() === 0 || s > 1.01) { show(n); return; }
      if (sliding) return;
      sliding = true;
      img.classList.add('out');
      tx = -dir * Math.min(innerWidth * 0.4, 260); ty = 0; apply(true);
      setTimeout(() => {
        show(n);
        img.classList.remove('anim'); tx = dir * 80; apply();
        void img.offsetWidth;
        img.classList.remove('out'); tx = 0; apply(true);
        sliding = false;
      }, 140 * motion());
    };
    const layer = {
      isLightbox: true,
      close(fromPop) {
        if (closed) return;
        closed = true;
        layers.splice(layers.indexOf(layer), 1);
        document.removeEventListener('keydown', onKey, true);
        window.removeEventListener('popstate', onPop);
        wrap.classList.remove('in');
        setTimeout(() => { wrap.remove(); }, 200 * motion());
        if (prevFocus && prevFocus.focus && document.contains(prevFocus)) prevFocus.focus({ preventScroll: true });
        if (!fromPop && history.state && history.state.lb) history.back();
      },
    };
    const onPop = () => layer.close(true);
    const onKey = (e) => {
      if (e.key === 'ArrowRight') { e.preventDefault(); e.stopPropagation(); slide(i + 1, 1); }
      else if (e.key === 'ArrowLeft') { e.preventDefault(); e.stopPropagation(); slide(i - 1, -1); }
      else if (e.key === '+' || e.key === '=') zoomAt(s * 1.4, innerWidth / 2, innerHeight / 2);
      else if (e.key === '-') zoomAt(s / 1.4, innerWidth / 2, innerHeight / 2);
      else if (e.key === '0') zoomAt(1, innerWidth / 2, innerHeight / 2);
      else if (e.key === 'Home' && multi) show(0);
      else if (e.key === 'End' && multi) show(items.length - 1);
    };
    layers.push(layer);
    document.addEventListener('keydown', onKey, true);
    history.pushState({ lb: 1 }, '');
    window.addEventListener('popstate', onPop);
    show(start);
    requestAnimationFrame(() => wrap.classList.add('in'));

    wrap.addEventListener('click', (e) => {
      const b = e.target.closest('[data-lb]');
      if (!b) return;
      if (b.dataset.lb === 'close') layer.close();
      else if (b.dataset.lb === 'next') slide(i + 1, 1);
      else if (b.dataset.lb === 'prev') slide(i - 1, -1);
    });
    stage.addEventListener('wheel', (e) => { e.preventDefault(); zoomAt(s * Math.exp(-e.deltaY * 0.0018), e.clientX, e.clientY); }, { passive: false });
    const dist = () => { const [a, b] = [...pts.values()]; return Math.hypot(a.x - b.x, a.y - b.y) || 1; };
    const mid = () => { const [a, b] = [...pts.values()]; return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }; };
    stage.addEventListener('pointerdown', (e) => {
      stage.setPointerCapture(e.pointerId);
      pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
      moved = false;
      if (pts.size === 2) g = { type: 'pinch', d: dist(), s0: s };
      else if (pts.size === 1) g = { type: 'drag', x: e.clientX, y: e.clientY, tx0: tx, ty0: ty, t: Date.now() };
    });
    stage.addEventListener('pointermove', (e) => {
      if (!pts.has(e.pointerId) || !g) return;
      pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (g.type === 'pinch' && pts.size === 2) {
        moved = true;
        const m = mid();
        zoomAt(g.s0 * dist() / g.d, m.x, m.y);
        img.classList.remove('anim');
        return;
      }
      if (g.type !== 'drag') return;
      const dx = e.clientX - g.x, dy = e.clientY - g.y;
      if (Math.abs(dx) + Math.abs(dy) > 6) moved = true;
      if (s > 1.01) { tx = g.tx0 + dx; ty = g.ty0 + dy; clampPan(); apply(); }
      else { g.dx = dx; g.dy = dy; tx = dx; ty = Math.abs(dy) > Math.abs(dx) ? dy : 0; img.style.transform = `translate(${tx}px, ${ty}px)`; wrap.style.setProperty('--lb-fade', String(Math.max(0.35, 1 - Math.abs(ty) / 500))); }
    });
    const end = (e) => {
      if (!pts.has(e.pointerId)) return;
      pts.delete(e.pointerId);
      if (g && g.type === 'drag' && !moved && !pts.size) {
        wrap.style.removeProperty('--lb-fade');
        const now = Date.now();
        if (now - lastTap < 320) { lastTap = 0; zoomAt(s > 1.01 ? 1 : 2.5, e.clientX, e.clientY); }
        else {
          lastTap = now;
          const r = img.getBoundingClientRect();
          const onImg = e.clientX >= r.left && e.clientX <= r.right && e.clientY >= r.top && e.clientY <= r.bottom;
          if (s <= 1.01 && !onImg) layer.close();
        }
        g = null; return;
      }
      if (g && g.type === 'drag' && s <= 1.01) {
        const dx = g.dx || 0, dy = g.dy || 0;
        wrap.style.removeProperty('--lb-fade');
        if (Math.abs(dy) > 110 && Math.abs(dy) > Math.abs(dx)) { layer.close(); g = null; return; }
        if (multi && Math.abs(dx) > 60 && Math.abs(dx) > Math.abs(dy)) { g = null; slide(i + (dx < 0 ? 1 : -1), dx < 0 ? 1 : -1); return; }
        tx = 0; ty = 0; apply(true);
      } else if (pts.size === 1) {
        const [p] = [...pts.values()];
        g = { type: 'drag', x: p.x, y: p.y, tx0: tx, ty0: ty };
        return;
      }
      if (!pts.size) g = null;
    };
    stage.addEventListener('pointerup', end);
    stage.addEventListener('pointercancel', end);
    $('.lb-btn', wrap).focus({ preventScroll: true });
  }
  // collect every photo in the container the clicked image sits in (a note body or a folder's photo grid)
  function photoItems(img) {
    const box = img.closest('#md, .gal, .rv-preview') || img.parentElement;
    const imgs = $$('img.zoomable', box);
    const items = imgs.map((im) => {
      const fc = im.closest('figure') && $('figcaption', im.closest('figure'));
      const alt = im.getAttribute('alt') || '';
      return { src: im.currentSrc || im.src, cap: (fc && fc.textContent.trim()) || (IMG_RE.test(alt) ? captionFromName(alt) : alt) };
    });
    return { items, start: Math.max(0, imgs.indexOf(img)) };
  }

  /* ---------- theme ---------- */
  function applyTheme() {
    if (S.theme === 'system') delete document.documentElement.dataset.theme; else document.documentElement.dataset.theme = S.theme;
    const tb = $('[data-theme-btn]');
    if (tb) { tb.innerHTML = I(isDark() ? 'sun' : 'moon'); const lab = isDark() ? 'Switch to light theme' : 'Switch to dark theme'; tb.title = lab; tb.setAttribute('aria-label', lab); }
    if (S.graph) setTimeout(() => S.graph && S.graph.refreshColors(), 30);
  }
  function appMenu(anchor) {
    openMenu(anchor, [
      { label: 'Theme: match system', icon: 'monitor', check: S.theme === 'system', run: () => { S.theme = 'system'; store.set('theme', 'system'); applyTheme(); } },
      { label: 'Theme: dark', icon: 'moon', check: S.theme === 'dark', run: () => { S.theme = 'dark'; store.set('theme', 'dark'); applyTheme(); } },
      { label: 'Theme: light', icon: 'sun', check: S.theme === 'light', run: () => { S.theme = 'light'; store.set('theme', 'light'); applyTheme(); } },
      '-',
      { label: 'AI access', icon: 'plug', run: () => go('#/connect') },
      { label: 'Refresh', icon: 'undo-2', run: async () => { await refreshTree(); await reloadCurrentNote(true); toast('Refreshed'); } },
      { label: 'Sign out', icon: 'log-out', run: async () => { await flush(); await api('/api/logout', { method: 'POST' }).catch(() => {}); showLogin(); } },
    ]);
  }

  /* ---------- global events ---------- */
  let suppressClick = false;
  function bindGlobal() {
    document.addEventListener('click', (e) => {
      const t = e.target;
      const cp = t.closest('[data-copy]');
      if (cp) { copyText($('code', cp.closest('.code')).textContent); return; }
      const scopeBtn = t.closest('[data-scope]');
      if (scopeBtn) { setScope(scopeBtn.dataset.scope); return; }
      const act = t.closest('[data-act]');
      if (act) {
        const a = act.dataset.act;
        if (a === 'row-menu') { e.stopPropagation(); rowMenu(act.closest('.row')); return; }
        handleAct(a, act);
        return;
      }
      const outline = t.closest('[data-outline]');
      if (outline) { const o = S.outline[Number(outline.dataset.outline)]; if (o) { o.el.scrollIntoView({ block: 'start', behavior: motion() ? 'smooth' : 'auto' }); if (!docked()) closeOverlays(); } return; }
      const zi = t.closest('img.zoomable');
      if (zi) { const { items, start } = photoItems(zi); openLightbox(items, start); return; }
      const row = t.closest('.row');
      if (row && $('#tree').contains(row)) {
        if (suppressClick) { suppressClick = false; return; }
        if (row.dataset.t === 'd') toggleDir(row.dataset.p); else go(noteHash(row.dataset.p));
        return;
      }
      const a = t.closest('a[href^="#/"]');
      if (a && narrow()) closeOverlays();
    });
    document.addEventListener('contextmenu', (e) => {
      const row = e.target.closest('#tree .row');
      if (row) { e.preventDefault(); rowMenu(row, { x: e.clientX, y: e.clientY }); }
    });
    document.addEventListener('keydown', (e) => {
      const typing = /^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName) || e.target.isContentEditable;
      if (e.key === 'Escape' && !layers.length && $('#shell') && $('#shell').dataset.overlay) { closeOverlays(); }
      else if (e.key === '/' && !typing && !layers.length && !e.ctrlKey && !e.metaKey && !e.altKey) { e.preventDefault(); openPalette(); }
      else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); openPalette(); }
      else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') { e.preventDefault(); if (S.note) save({ force: false }); }
      else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'e' && S.route.name === 'note') { e.preventDefault(); go(noteHash(S.route.path, !S.route.edit)); }
      else if (e.key === 'Enter' || e.key === ' ') {
        const row = e.target.closest && e.target.closest('#tree .row');
        if (row && e.target === row) { e.preventDefault(); row.click(); }
      }
    });
    const tree = $('#tree');
    let dragP = null;
    tree.addEventListener('dragstart', (e) => {
      const row = e.target.closest('.row');
      if (!row) return;
      dragP = row.dataset.p;
      e.dataTransfer.effectAllowed = 'move';
      e.dataTransfer.setData('text/plain', dragP);
      row.classList.add('dragging');
    });
    tree.addEventListener('dragend', () => { dragP = null; $$('.dragging,.drop', tree).forEach((x) => x.classList.remove('dragging', 'drop')); tree.classList.remove('drop'); });
    tree.addEventListener('dragover', (e) => {
      if (!dragP) return;
      const row = e.target.closest('.row');
      const folder = row && row.dataset.t === 'd' ? row.dataset.p : row ? dirname(row.dataset.p) : S.scope;
      if (folder === dragP || (folder && folder.startsWith(dragP + '/'))) return;
      e.preventDefault();
      $$('.drop', tree).forEach((x) => x.classList.remove('drop'));
      if (row && row.dataset.t === 'd') row.classList.add('drop'); else if (!row) tree.classList.add('drop');
    });
    tree.addEventListener('drop', (e) => {
      if (!dragP) return;
      e.preventDefault();
      const row = e.target.closest('.row');
      const folder = row && row.dataset.t === 'd' ? row.dataset.p : row ? dirname(row.dataset.p) : S.scope;
      const from = dragP; dragP = null;
      $$('.drop', tree).forEach((x) => x.classList.remove('drop')); tree.classList.remove('drop');
      if (folder === dirname(from)) return;
      doMove(from, (folder ? folder + '/' : '') + basename(from), { undo: true });
    });
    tree.addEventListener('dblclick', (e) => { const row = e.target.closest('.row.dir'); if (row) go(dirHash(row.dataset.p)); });
    // keyboard: arrows move through the file list, left/right fold and unfold folders
    tree.addEventListener('keydown', (e) => {
      const row = e.target.closest && e.target.closest('.row');
      if (!row || e.target !== row || !['ArrowDown', 'ArrowUp', 'ArrowLeft', 'ArrowRight'].includes(e.key)) return;
      const rows = $$('.row', tree), i = rows.indexOf(row);
      if (e.key === 'ArrowDown' && rows[i + 1]) { e.preventDefault(); rows[i + 1].focus(); }
      else if (e.key === 'ArrowUp' && rows[i - 1]) { e.preventDefault(); rows[i - 1].focus(); }
      else if (row.dataset.t === 'd') {
        const open = S.expanded.has(row.dataset.p);
        if ((e.key === 'ArrowRight' && !open) || (e.key === 'ArrowLeft' && open)) { e.preventDefault(); const p = row.dataset.p; toggleDir(p); const nr = $$('#tree .row').find((x) => x.dataset.p === p); nr && nr.focus(); }
      }
    });
    // phones: long-press a row for its menu (rename, move, delete)
    let lp = null;
    tree.addEventListener('touchstart', (e) => {
      const row = e.target.closest('.row');
      if (!row || e.target.closest('.more')) return;
      const t = e.touches[0];
      lp = { x: t.clientX, y: t.clientY, timer: setTimeout(() => { suppressClick = true; rowMenu(row, { x: lp.x, y: lp.y }); lp = null; }, 550) };
    }, { passive: true });
    const lpStop = () => { if (lp) { clearTimeout(lp.timer); lp = null; } };
    tree.addEventListener('touchmove', (e) => { if (lp && Math.hypot(e.touches[0].clientX - lp.x, e.touches[0].clientY - lp.y) > 8) lpStop(); }, { passive: true });
    tree.addEventListener('touchend', lpStop); tree.addEventListener('touchcancel', lpStop);
    // phones: swipe in from the left edge opens the file drawer, swipe left closes it
    let sw = null;
    document.addEventListener('touchstart', (e) => {
      const t = e.touches[0], ov = $('#shell') && $('#shell').dataset.overlay;
      sw = e.touches.length === 1 && narrow() && !layers.length && S.route.name !== 'graph' && ((t.clientX < 22 && !ov) || ov === 'side') ? { x: t.clientX, y: t.clientY, ov } : null;
    }, { passive: true });
    document.addEventListener('touchend', (e) => {
      if (!sw) return;
      const t = e.changedTouches[0], dx = t.clientX - sw.x, dy = t.clientY - sw.y;
      if (Math.abs(dy) < 70 && Math.abs(dx) > 60) {
        const s = $('#shell');
        if (!sw.ov && dx > 0) s.dataset.overlay = 'side'; else if (sw.ov === 'side' && dx < 0) s.dataset.overlay = '';
      }
      sw = null;
    }, { passive: true });
    const sc = $('#scopes');
    if (sc) sc.addEventListener('wheel', (e) => { if (Math.abs(e.deltaY) > Math.abs(e.deltaX)) { sc.scrollLeft += e.deltaY; e.preventDefault(); } }, { passive: false });
    window.addEventListener('hashchange', renderRoute);
    window.addEventListener('online', () => { if (S.note && S.note.dirty && !conflict) save(); poll(); });
    window.addEventListener('pagehide', () => { if (S.note && S.note.dirty) save({ keepalive: true }); });
    document.addEventListener('visibilitychange', () => { if (document.hidden) flush(); else { poll(); refreshGoogle(); } });
    matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => { applyTheme(); });
  }

  function handleAct(a, el) {
    switch (a) {
      case 'drawer': { const s = $('#shell'); s.dataset.overlay = s.dataset.overlay === 'side' ? '' : 'side'; break; }
      case 'close-overlays': closeOverlays(); break;
      case 'palette': closeOverlays(); openPalette(); break;
      case 'new-note': closeOverlays(); newNoteDialog(); break;
      case 'new-folder': newFolder(S.scope); break;
      case 'app-menu': appMenu(el); break;
      case 'theme': S.theme = isDark() ? 'light' : 'dark'; store.set('theme', S.theme); applyTheme(); break;
      case 'new-note-here': newNoteDialog({ folder: el.dataset.p }); break;
      case 'mode-read': if (S.route.name === 'note') go(noteHash(S.route.path, false)); break;
      case 'mode-edit': if (S.route.name === 'note') go(noteHash(S.route.path, true)); break;
      case 'panel': {
        const s = $('#shell');
        if (docked()) { S.panel = s.dataset.panel !== 'open'; s.dataset.panel = S.panel ? 'open' : 'closed'; store.set('panel', S.panel); }
        else s.dataset.overlay = s.dataset.overlay === 'panel' ? '' : 'panel';
        break;
      }
      case 'note-menu': {
        const p = S.note.p;
        openMenu(el, [
          { label: 'Rename', icon: 'pencil', run: () => renameItem(p) },
          { label: 'Move to…', icon: 'folder-input', run: () => moveItem(p) },
          { label: 'Copy link', icon: 'link', run: () => copyText(`[[${titleOf(p)}]]`, 'link') },
          { label: 'Download', icon: 'download', run: () => downloadNote() },
          '-',
          { label: 'Delete', icon: 'trash-2', danger: true, run: () => deleteItem(p, false) },
        ]);
        break;
      }
      case 'use-theirs': if (conflict) { S.note.m = conflict.m; S.note.text = conflict.content; S.note.draft = conflict.content; S.note.dirty = false; conflict = null; renderRoute(); } break;
      case 'keep-mine': if (conflict) { S.note.m = conflict.m; conflict = null; hideBanner(); save({ force: true }); } break;
      case 'g-in': S.graph && S.graph.zoom(1.6); break;
      case 'g-out': S.graph && S.graph.zoom(1 / 1.6); break;
      case 'g-reset': S.graph && S.graph.reset(); break;
      case 'g-3d': {
        // Switch between the 2D canvas graph and the 3D graph, and remember the choice.
        S.graph3d = !S.graph3d; store.set('graph3d', S.graph3d);
        if (S.route.name === 'graph') renderRoute();
        break;
      }
      case 'rv-approve': decide('approve'); break;
      case 'rv-reject': decide('reject'); break;
      case 'rv-tab': {
        const seg = el.closest('.seg'), diff = el.dataset.tab === 'diff';
        seg.dataset.mode = diff ? 'read' : 'edit';
        $$('button', seg).forEach((b) => b.setAttribute('aria-selected', String(b === el)));
        $('#rv-diff').hidden = !diff; $('#rv-preview').hidden = diff;
        break;
      }
      case 'conn-new': newConnectionDialog(); break;
      case 'conn-edit': { const c = (S.conns || []).find((x) => x.id === el.dataset.id); if (c) newConnectionDialog(c); break; }
      case 'google-link': location.href = '/oauth/google/start?link=1'; break;
      case 'google-unlink': unlinkGoogle(el.dataset.sub); break;
      case 'conn-revoke': revokeConnection(el.dataset.id, el.closest('.conn').querySelector('.conn-name').textContent); break;
      default: break;
    }
  }
  function downloadNote() {
    const blob = new Blob([S.note.draft], { type: 'text/markdown' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob); a.download = basename(S.note.p); a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }

  /* ---------- background refresh ---------- */
  let polling = false, pollTicks = 0;
  async function poll() {
    if (polling || document.hidden || !$('#shell')) return;
    polling = true;
    if (++pollTicks % 6 === 0) refreshGoogle();
    try {
      const d = await api('/api/tree');
      if (d.v !== S.v) {
        setEntries(d.entries, d.v);
        const more = (d.pending || 0) > S.pending;
        S.pending = d.pending || 0;
        if (more) toast('An AI proposed a change', { action: 'Review', onAction: () => go('#/inbox') });
        renderScopes(); renderTree(); renderBadges();
        const n = S.note;
        if (n && S.route.name === 'note') {
          const cur = S.byPath.get(n.p);
          if (!cur) toast('This note was removed elsewhere.', { error: true });
          else if (cur.m !== n.m && !n.saving) {
            if (!n.dirty) { await reloadCurrentNote(true); toast('Updated from another device'); }
            else if (!conflict) { conflict = { m: cur.m, content: (await api('/api/note?path=' + encodeURIComponent(n.p))).content }; showBanner(); }
          }
        }
        if (['home', 'inbox', 'folder'].includes(S.route.name)) renderRoute();
      }
    } catch { /* offline: try again next tick */ }
    polling = false;
  }

  /* ---------- login ---------- */
  function showLogin(msg) {
    layers.slice().forEach((l) => l.close());
    S.note = null; S.expanded = new Set(store.get('expanded', null) || []);
    $('#app').innerHTML = `<div class="login"><form class="login-card" id="login-form">
      <div class="login-icon">${I('lock')}</div><h1>Brain</h1><p class="muted">Your private second brain. Enter your password to continue.</p>
      <input type="password" name="password" placeholder="Password" autocomplete="current-password" aria-label="Password" required>
      <p class="err" id="login-err" role="alert" ${msg ? '' : 'hidden'}>${esc(msg || '')}</p>
      <button class="btn primary wide">Unlock</button></form></div>`;
    const form = $('#login-form');
    $('input', form).focus();
    fetch('/api/auth-config').then((r) => r.json()).then((c) => {
      if (c.google && $('#login-form')) $('#login-form').insertAdjacentHTML('beforeend', '<a class="btn wide" href="/oauth/google/start">Continue with Google</a>');
    }).catch(() => {});
    form.onsubmit = async (e) => {
      e.preventDefault();
      const btn = $('button', form), err = $('#login-err');
      btn.disabled = true;
      try {
        await api('/api/login', { method: 'POST', body: { password: $('input', form).value } });
        location.reload();
      } catch (er) { err.hidden = false; err.textContent = er.message; btn.disabled = false; $('input', form).select(); }
    };
  }

  async function boot() {
    applyTheme();
    try { const me = await api('/api/me'); S.hasAgents = !!me.agents; S.hasFamily = !!me.family; S.hasApp = !!me.app; } catch (e) { if (e.status === 401) return; $('#app').innerHTML = `<div class="login"><div class="login-card"><h1>Can’t reach the server</h1><p class="muted">${esc(e.message)}</p><button class="btn primary wide" id="retry">Try again</button></div></div>`; $('#retry').onclick = () => location.reload(); window.addEventListener('online', () => location.reload(), { once: true }); return; }
    buildShell();
    applyTheme();
    refreshGoogle();
    try { await refreshTree(); } catch { return; }
    bindGlobal();
    await renderRoute();
    setInterval(poll, 8000);
  }

  applyTheme();
  boot();
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js').catch(() => {});
})();
