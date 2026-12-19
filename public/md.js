'use strict';
// Markdown rendering: frontmatter, wikilinks, tags, callouts, sanitizing.
(function () {
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const noExt = (p) => p.replace(/\.md$/i, '');
  const encPath = (p) => p.split('/').map(encodeURIComponent).join('/');

  function makeResolver(paths) {
    const list = paths.map((p) => ({ p, k: noExt(p).toLowerCase() }));
    return (target) => {
      const t = noExt(String(target).trim()).toLowerCase().replace(/^\/+/, '');
      if (!t) return null;
      let best = null;
      for (const n of list) {
        if (n.k === t) return n.p;
        if (n.k.endsWith('/' + t) && (!best || n.p.length < best.length)) best = n.p;
      }
      return best;
    };
  }

  const FM_RE = /^---\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/;
  function parseFrontmatter(src) {
    const m = FM_RE.exec(src);
    if (!m) return { props: null, tags: [], body: src, len: 0 };
    const props = {};
    let key = null;
    for (const line of m[1].split(/\r?\n/)) {
      const kv = /^([A-Za-z0-9_-]+):\s*(.*)$/.exec(line);
      const li = /^\s*-\s+(.*)$/.exec(line);
      if (kv) {
        key = kv[1];
        let v = kv[2].trim();
        if (v.startsWith('[') && v.endsWith(']')) props[key] = v.slice(1, -1).split(',').map((x) => x.trim()).filter(Boolean);
        else props[key] = v ? [v.replace(/^["']|["']$/g, '')] : [];
      } else if (li && key) props[key].push(li[1].trim().replace(/^["']|["']$/g, ''));
    }
    const tags = (props.tags || props.tag || []).flatMap((t) => String(t).split(/[,\s]+/)).map((t) => t.replace(/^#/, '')).filter(Boolean);
    return { props, tags, body: src.slice(m[0].length), len: m[0].length };
  }

  const ctx = { resolve: () => null, attach: () => null, exists: () => true, dir: '' };
  const TAG_RE = /^#([\p{L}\p{N}_/-]*\p{L}[\p{L}\p{N}_/-]*)/u;

  marked.use({
    gfm: true,
    breaks: true,
    extensions: [
      {
        name: 'wikilink',
        level: 'inline',
        start(src) { const i = src.search(/!?\[\[/); return i < 0 ? undefined : i; },
        tokenizer(src) {
          const m = /^(!?)\[\[([^\]\n|#]+?)(#[^\]\n|]*)?(\|[^\]\n]*)?\]\]/.exec(src);
          if (m) return { type: 'wikilink', raw: m[0], embed: !!m[1], target: m[2].trim(), heading: (m[3] || '').slice(1), alias: (m[4] || '').slice(1).trim() };
        },
        renderer(t) {
          if (t.embed) {
            const a = ctx.attach(t.target);
            if (a && /\.(mp4|webm|m4v|mov)$/i.test(a)) return `<video class="embed" src="/api/raw?path=${encodeURIComponent(a)}" controls preload="metadata" playsinline></video>`;
            if (a) return `<img class="embed" src="/api/raw?path=${encodeURIComponent(a)}" alt="${esc(t.alias || t.target)}" loading="lazy" decoding="async">`;
          }
          const p = ctx.resolve(t.target);
          const base = t.target.split('/').pop();
          const label = t.alias || (t.heading ? `${base} › ${t.heading}` : base);
          const href = p ? `#/n/${encPath(p)}${t.heading ? '?h=' + encodeURIComponent(t.heading) : ''}` : `#/new/${encodeURIComponent(t.target)}`;
          return `<a class="wikilink${p ? '' : ' missing'}" href="${href}">${esc(label)}</a>`;
        },
      },
      {
        name: 'tag',
        level: 'inline',
        start(src) { const i = src.search(/(?:^|(?<=\s))#[\p{L}]/u); return i < 0 ? undefined : i; },
        tokenizer(src) {
          const m = TAG_RE.exec(src);
          if (m) return { type: 'tag', raw: m[0], tag: m[1] };
        },
        renderer(t) { return `<a class="tag" href="#/search/${encodeURIComponent('#' + t.tag)}">#${esc(t.tag)}</a>`; },
      },
    ],
  });

  DOMPurify.addHook('afterSanitizeAttributes', (node) => {
    if (node.tagName === 'A') {
      const href = node.getAttribute('href') || '';
      if (/^https?:/i.test(href)) { node.setAttribute('target', '_blank'); node.setAttribute('rel', 'noopener noreferrer'); }
      else if (href && !/^([a-z][a-z0-9+.-]*:|#|\/|\?)/i.test(href)) {
        const [pathPart, ...fragParts] = href.split('#');
        let decoded = pathPart;
        try { decoded = decodeURI(pathPart); } catch { /* keep raw */ }
        if (/\.md$/i.test(decoded)) {
          const out = [];
          for (const seg of (ctx.dir ? ctx.dir.split('/') : []).concat(decoded.split('/'))) { if (seg === '..') out.pop(); else if (seg && seg !== '.') out.push(seg); }
          const p = out.join('/');
          const found = ctx.exists(p);
          let frag = fragParts.join('#');
          try { frag = decodeURIComponent(frag); } catch { /* keep raw */ }
          node.setAttribute('href', found ? `#/n/${encPath(p)}${frag ? '?h=' + encodeURIComponent(frag) : ''}` : `#/new/${encodeURIComponent((out[out.length - 1] || '').replace(/\.md$/i, ''))}`);
          node.setAttribute('class', 'wikilink' + (found ? '' : ' missing'));
        }
      }
    }
    if (node.tagName === 'IMG') {
      const src = node.getAttribute('src') || '';
      if (src && !/^(https?:|data:|\/)/i.test(src)) {
        const parts = (ctx.dir ? ctx.dir.split('/') : []).concat(decodeURI(src).split('/'));
        const out = [];
        for (const s of parts) { if (s === '..') out.pop(); else if (s && s !== '.') out.push(s); }
        node.setAttribute('src', '/api/raw?path=' + encodeURIComponent(out.join('/')));
      }
    }
  });

  function render(body, opts) {
    ctx.resolve = opts.resolve;
    ctx.attach = opts.attach;
    ctx.exists = opts.exists || (() => true);
    ctx.dir = opts.dir || '';
    const html = marked.parse(body, { async: false });
    return DOMPurify.sanitize(html, { ADD_ATTR: ['target'] });
  }

  // Paragraphs that only hold images (each optionally followed by an *italic caption*) become figures;
  // neighbouring figures merge into one gallery so a photo note looks like an album.
  function groupPhotos(root) {
    for (const el of [...root.children]) {
      if (el.tagName !== 'P') continue;
      const prev = el.previousElementSibling;
      const only = el.children.length === 1 && el.firstElementChild.tagName === 'EM' && !el.textContent.replace(el.firstElementChild.textContent, '').trim();
      if (only && prev && prev.classList.contains('photos')) {
        const last = prev.lastElementChild;
        if (last && !last.querySelector('figcaption')) {
          const fc = document.createElement('figcaption');
          fc.append(...el.firstElementChild.childNodes);
          last.append(fc); el.remove();
        }
        continue;
      }
      const items = [];
      let cur = null, ok = true;
      for (const n of el.childNodes) {
        if (n.nodeType === 3) { if (!n.nodeValue.trim()) continue; if (cur && !cur.cap && n.nodeValue.trim().length <= 240) { cur.cap = n; continue; } ok = false; break; }
        if (n.tagName === 'BR') continue;
        if (n.tagName === 'IMG') { cur = { img: n, cap: null }; items.push(cur); continue; }
        if (n.tagName === 'EM' && cur && !cur.cap) { cur.cap = n; continue; }
        ok = false; break;
      }
      if (!ok || !items.length) continue;
      const box = document.createElement('div');
      box.className = 'photos';
      for (const it of items) {
        const f = document.createElement('figure');
        f.className = 'ph';
        f.append(it.img);
        if (it.cap) { const fc = document.createElement('figcaption'); if (it.cap.nodeType === 3) { it.cap.nodeValue = it.cap.nodeValue.trim(); fc.append(it.cap); } else fc.append(...it.cap.childNodes); f.append(fc); }
        box.append(f);
      }
      if (prev && prev.classList.contains('photos')) { prev.append(...box.children); el.remove(); } else el.replaceWith(box);
    }
    root.querySelectorAll('.photos').forEach((b) => { b.dataset.n = Math.min(b.children.length, 4); });
  }

  const CALLOUT_RE = /^\s*\[!([A-Za-z]+)\][+-]?[ \t]*([^\n]*)/;
  function enhance(root, onToggleTask) {
    root.querySelectorAll('table').forEach((t) => {
      const w = document.createElement('div');
      w.className = 'table-wrap';
      t.replaceWith(w);
      w.appendChild(t);
    });
    root.querySelectorAll('blockquote').forEach((bq) => {
      const p = bq.firstElementChild;
      const first = p && p.firstChild;
      if (!p || p.tagName !== 'P' || !first || first.nodeType !== 3) return;
      const m = CALLOUT_RE.exec(first.nodeValue);
      if (!m) return;
      const type = m[1].toLowerCase();
      const danger = /^(danger|error|bug|failure)$/.test(type);
      bq.className = 'callout' + (danger ? ' danger' : '');
      bq.dataset.callout = type;
      first.nodeValue = first.nodeValue.slice(m[0].length);
      if (!first.nodeValue) first.remove();
      if (p.firstChild && p.firstChild.nodeName === 'BR') p.firstChild.remove();
      const title = document.createElement('div');
      title.className = 'callout-title';
      const ico = danger || /^(warning|caution)$/.test(type) ? 'triangle-alert' : /^(tip|hint|success|check|done)$/.test(type) ? 'circle-check' : /^(quote|cite)$/.test(type) ? 'quote' : /^(example|todo)$/.test(type) ? 'list' : 'info';
      title.innerHTML = window.icon(ico) + `<span>${esc(m[2] || type[0].toUpperCase() + type.slice(1))}</span>`;
      bq.prepend(title);
      if (!p.textContent.trim() && !p.querySelector('*')) p.remove();
    });
    groupPhotos(root);
    const boxes = root.querySelectorAll('input[type=checkbox]');
    boxes.forEach((b, i) => {
      b.disabled = false;
      b.dataset.i = i;
      b.setAttribute('aria-label', 'Toggle task');
      if (onToggleTask) b.addEventListener('change', () => onToggleTask(i, b.checked));
    });
    const used = new Map();
    const outline = [];
    root.querySelectorAll('h1,h2,h3,h4').forEach((h) => {
      let id = h.textContent.trim().toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-|-$/g, '') || 'section';
      const n = used.get(id) || 0;
      used.set(id, n + 1);
      if (n) id += '-' + n;
      h.id = 'h-' + id;
      outline.push({ level: Number(h.tagName[1]), text: h.textContent.trim(), el: h });
    });
    return outline;
  }

  // Toggle the nth task checkbox in the markdown source (skipping fenced code).
  function toggleTask(src, index, checked) {
    const lines = src.split('\n');
    let fence = false, n = -1;
    for (let i = 0; i < lines.length; i++) {
      if (/^\s*(```|~~~)/.test(lines[i])) { fence = !fence; continue; }
      if (fence) continue;
      const m = /^(\s*(?:[-*+]|\d+[.)])\s+\[)([ xX])(\])/.exec(lines[i]);
      if (!m) continue;
      if (++n === index) { lines[i] = m[1] + (checked ? 'x' : ' ') + m[3] + lines[i].slice(m[0].length); return lines.join('\n'); }
    }
    return null;
  }

  window.MD = { esc, noExt, encPath, makeResolver, parseFrontmatter, render, enhance, toggleTask };
})();
