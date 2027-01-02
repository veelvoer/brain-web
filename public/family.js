'use strict';
// Stamboom: read-only family tree. Data comes from /api/family (login required, relations are private, see server.js familyTree).
// Layout: three generation columns left to right; each person has a column (x) and a row (y, half rows allowed).
window.FamilyView = (() => {
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const encPath = (p) => p.split('/').map(encodeURIComponent).join('/');
  if (window.ICONS && !window.ICONS.users) {
    window.ICONS.users = '<path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2" /> <circle cx="9" cy="7" r="4" /> <path d="M22 21v-2a4 4 0 0 0-3-3.87" /> <path d="M16 3.13a4 4 0 0 1 0 7.75" />';
  }

  function mount(el, { api }) {
    let dead = false, data = null, ro = null, raf = 0;

    function cardsHtml(people) {
      return people.map((p) => {
        const inner = `<span class="fam-av">${p.photo ? `<img src="/api/raw?path=${encodeURIComponent(p.photo)}" alt="" loading="lazy">` : esc(p.name.charAt(0).toUpperCase())}</span><span class="fam-name">${esc(p.name)}</span>${p.label ? `<span class="fam-label">${esc(p.label)}</span>` : ''}`;
        const cls = `fam-card${p.self ? ' me' : ''}`;
        const label = esc(p.name + (p.label ? `, ${p.label}` : ''));
        return p.note
          ? `<a class="${cls}" data-id="${esc(p.id)}" href="#/n/${encPath(p.note)}" aria-label="${label}">${inner}</a>`
          : `<div class="${cls}" data-id="${esc(p.id)}" aria-label="${label}">${inner}</div>`;
      }).join('');
    }

    // Draws the lines in px for the current width. Cards are positioned first, then connectors are computed from their boxes.
    function layout() {
      const canvas = el.querySelector('.fam-canvas');
      if (!canvas || !data) return;
      const people = data.people, byId = new Map(people.map((p) => [p.id, p]));
      const W = canvas.clientWidth;
      const maxX = Math.max(0, ...people.map((p) => p.x));
      const pad = 6, colW = (W - 2 * pad) / (maxX + 1);
      const cw = Math.min(180, Math.floor(colW * 0.8));
      const cards = new Map([...canvas.querySelectorAll('.fam-card')].map((c) => [c.dataset.id, c]));
      for (const c of cards.values()) c.style.width = cw + 'px';
      const h = [...cards.values()][0] ? [...cards.values()][0].offsetHeight : 0;
      const pitch = h + 24;
      const L = (p) => pad + p.x * colW + (colW - cw) / 2;
      const G = (p) => ({ L: L(p), R: L(p) + cw, cx: L(p) + cw / 2, cy: p.y * pitch + h / 2, top: p.y * pitch, bot: p.y * pitch + h });
      let maxBot = 0;
      for (const p of people) {
        const c = cards.get(p.id); if (!c) continue;
        const g = G(p);
        c.style.left = g.L + 'px'; c.style.top = g.top + 'px';
        maxBot = Math.max(maxBot, g.bot);
      }
      canvas.style.height = (maxBot + pad) + 'px';

      const out = [];
      const seg = (d, cls) => out.push(`<path d="${d}" class="${cls}"/>`);
      // marriages: solid when together, dashed when former
      for (const l of data.links) {
        if (l.type !== 'partner' && l.type !== 'former') continue;
        const a = byId.get(l.a), b = byId.get(l.b); if (!a || !b) continue;
        const A = G(a), B = G(b);
        if (a.x === b.x) {
          const [up, dn] = A.top <= B.top ? [A, B] : [B, A];
          seg(`M${A.cx} ${up.bot}V${dn.top}`, `fam-${l.type}`);
        } else {
          const [Lf, Rt] = A.cx < B.cx ? [A, B] : [B, A];
          seg(`M${Lf.R} ${Lf.cy}H${Rt.L}`, `fam-${l.type}`);
        }
      }
      // children: one bus per set of parents, from the midpoint of the couple to the children
      const parents = new Map(), kids = new Map(), steps = new Map();
      for (const l of data.links) {
        if (l.type === 'child') {
          if (!parents.has(l.b)) parents.set(l.b, []);
          parents.get(l.b).push(l.a);
        } else if (l.type === 'step') {
          if (!steps.has(l.b)) steps.set(l.b, []);
          steps.get(l.b).push(l.a);
        }
      }
      const groups = new Map();
      for (const [kid, ps] of parents) {
        const key = [...ps].sort().join('|');
        if (!groups.has(key)) groups.set(key, { ps: [...ps].sort(), kids: [] });
        groups.get(key).kids.push(kid);
      }
      for (const g of groups.values()) {
        const ps = g.ps.map((id) => byId.get(id)).filter(Boolean);
        const kids = g.kids.map((id) => byId.get(id)).filter(Boolean);
        if (!ps.length || !kids.length) continue;
        const PG = ps.map(G);
        let X, Y;
        if (PG.length === 2) { X = (PG[0].cx + PG[1].cx) / 2; Y = (PG[0].cy + PG[1].cy) / 2; }
        else { X = PG[0].R; Y = PG[0].cy; }
        const pCol = ps[0].x, kCol = Math.min(...kids.map((k) => k.x));
        if (kCol <= pCol) continue;
        const busX = (L(kids[0]) + PG[0].R) / 2;   // the gap between the parent and child columns
        const KG = kids.map(G);
        const ys = [Y, ...KG.map((k) => k.cy)];
        let d = `M${X} ${Y}H${busX}`;
        if (KG.length > 1 || KG[0].cy !== Y) d += `M${busX} ${Math.min(...ys)}V${Math.max(...ys)}`;
        for (const k of KG) d += `M${busX} ${k.cy}H${k.L}`;
        seg(d, 'fam-child');
      }
      // step parents: dashed diagonal into the child, split when there are two
      for (const [kid, list] of steps) {
        const k = byId.get(kid); if (!k) continue;
        const KG = G(k);
        list.forEach((sid, i) => {
          const s = byId.get(sid); if (!s) return;
          const S = G(s), off = list.length > 1 ? (i - (list.length - 1) / 2) * 16 : 0;
          const fromRight = s.x < k.x;
          const sx = fromRight ? S.R : S.L, ex = fromRight ? KG.L : KG.R;
          seg(`M${sx} ${S.cy}L${ex} ${KG.cy + off}`, 'fam-step');
        });
      }
      const old = canvas.querySelector('.fam-lines'); if (old) old.remove();
      canvas.insertAdjacentHTML('afterbegin', `<svg class="fam-lines" width="${W}" height="${maxBot + pad}" viewBox="0 0 ${W} ${maxBot + pad}" aria-hidden="true">${out.join('')}</svg>`);
    }

    function render() {
      el.innerHTML = `<header class="hero"><h1>Stamboom</h1><p class="muted">De familie. Tik op een naam om de notitie te openen.</p></header>
        <div class="fam"><div class="fam-canvas">${cardsHtml(data.people)}</div></div>
        <ul class="fam-legend" aria-label="Legenda">
          <li><svg viewBox="0 0 40 10" aria-hidden="true"><path d="M0 5H40" class="fam-partner"/></svg>Getrouwd of samen</li>
          <li><svg viewBox="0 0 40 10" aria-hidden="true"><path d="M0 5H40" class="fam-former"/></svg>Gescheiden</li>
          <li><svg viewBox="0 0 40 10" aria-hidden="true"><path d="M0 5H40" class="fam-step"/></svg>Stiefouder</li>
        </ul>`;
      // photos and fonts can change the card height: lay out again once they are in
      layout();
      el.querySelectorAll('.fam-card img').forEach((img) => img.addEventListener('load', () => layout(), { once: true }));
      if (document.fonts && document.fonts.ready) document.fonts.ready.then(() => { if (!dead) layout(); });
      if (window.ResizeObserver) {
        ro = new ResizeObserver(() => { cancelAnimationFrame(raf); raf = requestAnimationFrame(() => { if (!dead) layout(); }); });
        ro.observe(el);
      }
    }

    el.innerHTML = '<p class="muted">Laden…</p>';
    api('/api/family').then((d) => {
      if (dead) return;
      data = d;
      if (!d.people.length) { el.innerHTML = '<p class="muted">Er staan nog geen familieleden in de stamboom.</p>'; return; }
      render();
    }).catch((e) => {
      if (dead) return;
      el.innerHTML = `<p class="muted">De stamboom kon niet geladen worden: ${esc(e.message)}</p>`;
    });

    return {
      destroy() { dead = true; cancelAnimationFrame(raf); if (ro) ro.disconnect(); },
    };
  }

  return { mount };
})();
