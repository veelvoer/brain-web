'use strict';
// Agents page: read-only live view of the AI agents and their step plans.
window.AgentsView = (() => {
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  Object.assign(window.ICONS, {
    'circle': '<circle cx="12" cy="12" r="10" />',
    'circle-dot': '<circle cx="12" cy="12" r="10" /> <circle cx="12" cy="12" r="3" />',
    'circle-minus': '<circle cx="12" cy="12" r="10" /> <path d="M8 12h8" />',
  });
  const I = (n, c) => icon(n, c);
  const LABEL = { busy: 'Working now', idle: 'Waiting for you', running: 'Running', done: 'Done', failed: 'Failed', stopped: 'Stopped' };
  const STEP = { done: 'circle-check', active: 'circle-dot', todo: 'circle', failed: 'circle-x', stopped: 'circle-minus', skipped: 'circle-minus' };
  const dur = (ms) => { const s = Math.max(0, Math.round(ms / 1000)); return s < 60 ? `${s}s` : s < 3600 ? `${Math.floor(s / 60)}m ${s % 60}s` : `${Math.floor(s / 3600)}h ${Math.floor(s % 3600 / 60)}m`; };
  const ago = (ms) => { const s = Math.max(0, Math.round(ms / 1000)); return s < 5 ? 'now' : s < 60 ? `${s}s ago` : s < 3600 ? `${Math.floor(s / 60)} min ago` : s < 86400 ? `${Math.floor(s / 3600)} h ago` : `${Math.floor(s / 86400)} d ago`; };
  const modelName = (m) => m.replace(/^.*\//, '').replace(/^claude-/, '').replace(/-(\d+)-(\d+).*$/, ' $1.$2').replace(/^./, (c) => c.toUpperCase());
  const SOURCE = { telegram: 'Telegram', tui: 'Terminal', signal: 'Signal', oneshot: 'One-off task', local: 'Local' };
  const when = (t) => { const d = new Date(t), days = Math.round((new Date(t).setHours(0, 0, 0, 0) - new Date().setHours(0, 0, 0, 0)) / 86400000); return days === 0 ? `Today ${clock(t)}` : days === 1 ? `Tomorrow ${clock(t)}` : d.toLocaleDateString([], { day: 'numeric', month: 'short', ...(d.getFullYear() !== new Date().getFullYear() ? { year: 'numeric' } : {}) }); };
  const clock = (t) => new Date(t).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });

  // the same thing several times in a row becomes one line
  const fold = (list) => list.reduce((o, e) => { const l = o[o.length - 1]; if (l && l.text === e.text && (l.state === 'failed') === (e.state === 'failed')) l.n++; else o.push({ ...e, n: 1 }); return o; }, []);

  function mount(el, { api }) {
    let agents = [], past = [], live = [], jobs = [], v = '', p = '', skew = 0, filter = 'all', dead = false, timer = 0, all = false;
    const open = new Map();
    const now = () => Date.now() + skew;
    const isOpen = (a) => (open.has(a.id) ? open.get(a.id) : a.status === 'running');

    function card(a) {
      const o = isOpen(a), cur = a.steps.find((s) => s.state === 'active'), run = a.status === 'running';
      return `<article class="ag ag-${a.status}" data-id="${esc(a.id)}">
        <button class="ag-head" data-key="h-${esc(a.id)}" data-open="${esc(a.id)}" aria-expanded="${o}">
          <span class="ag-main"><span class="ag-title">${esc(a.title)}</span>
          <span class="ag-meta"><span class="ag-state"><i></i>${LABEL[a.status]}</span>${a.model ? `<span>${esc(modelName(a.model))}</span>` : ''}${a.kind === 'chat' ? `<span>${esc(SOURCE[a.source] || a.source)}</span>` : `<span data-dur="${a.start}" data-end="${a.end}"></span>`}${a.kind === 'cron' ? '<span>Scheduled</span>' : ''}<span data-ago="${run ? a.last : a.end || a.last}"></span></span></span>
          ${I('chevron-down', 'icon ag-chev')}
        </button>
        ${!a.total ? '' : `<div class="ag-prog"><div class="ag-bar" role="progressbar" aria-label="Steps done" aria-valuemin="0" aria-valuemax="${a.total}" aria-valuenow="${a.done}"><i data-w="${a.total ? a.done / a.total : 0}"></i></div><span>${a.done}/${a.total}</span></div>`}
        ${!o ? (run && cur ? `<p class="ag-now">${esc(cur.title)}</p>` : '') : `
        ${a.total ? `<ol class="ag-steps">${a.steps.map((s) => `<li class="st-${s.state}">${I(STEP[s.state] || 'circle')}<span>${esc(s.title)}${s.state === 'active' && a.activity[0] ? `<small>${esc(a.activity[0].text)}</small>` : ''}</span></li>`).join('')}</ol>
        <p class="ag-src">${a.planned ? 'Plan written by the agent' : 'Steps estimated from what the agent does'}</p>` : ''}
        ${a.summary ? `<h3>Result</h3><p class="ag-sum">${esc(a.summary)}</p>` : ''}
        ${a.activity.length ? `<h3>Recent activity</h3><ul class="ag-act">${fold(a.activity).map((e) => `<li class="ac-${e.state}"><time>${clock(e.at)}</time><span>${esc(e.text)}${e.n > 1 ? ` ×${e.n}` : ''}${e.state === 'failed' ? ' (failed)' : ''}</span></li>`).join('')}</ul>` : ''}`}
      </article>`;
    }
    function tick() {
      for (const x of el.querySelectorAll('[data-dur]')) x.textContent = dur((Number(x.dataset.end) || now()) - Number(x.dataset.dur));
      for (const x of el.querySelectorAll('[data-ago]')) x.textContent = ago(now() - Number(x.dataset.ago));
    }
    function draw() {
      const key = document.activeElement && el.contains(document.activeElement) ? document.activeElement.dataset.key : '';
      const n = (s) => agents.filter((a) => s.includes(a.status)).length;
      const tabs = [['all', 'All', agents.length], ['running', 'Running', n(['running'])], ['done', 'Done', n(['done'])], ['failed', 'Failed', n(['failed', 'stopped'])]];
      const list = agents.filter((a) => filter === 'all' || a.status === filter || (filter === 'failed' && a.status === 'stopped'));
      const run = list.filter((a) => a.status === 'running'), rest = list.filter((a) => a.status !== 'running');
      const chats = live.filter((a) => a.kind === 'chat');
      const shown = all ? rest : rest.slice(0, 15);
      el.innerHTML = `<header class="hero"><h1>Agents</h1><p class="muted">${n(['running'])} running · ${n(['done'])} done</p></header>
        <div class="chips ag-tabs">${tabs.map(([k, l, c]) => `<button class="chip${filter === k ? ' on' : ''}" data-key="t-${k}" data-filter="${k}" aria-pressed="${filter === k}">${l} ${c}</button>`).join('')}</div>
        ${run.length ? `<section><h2>Running now</h2>${run.map(card).join('')}</section>` : ''}
        ${filter === 'all' && chats.length ? `<section><h2>Chats with your assistant</h2>${chats.map(card).join('')}</section>` : ''}
        ${rest.length ? `<section><h2>Finished</h2>${shown.map(card).join('')}${shown.length < rest.length ? `<button class="btn wide" data-key="more" data-more>Show all ${rest.length}</button>` : ''}</section>` : ''}
        ${!list.length ? '<p class="empty">No agents here right now.</p>' : ''}
        ${filter === 'all' && jobs.length ? `<section><h2>Scheduled</h2><ul class="ag-jobs">${jobs.map((x) => `<li>${I(x.script ? 'code' : 'clock')}<span><b>${esc(x.name)}</b><small>${x.every ? `Every ${x.every} min` : x.next ? when(x.next) : ''}${x.ok === false ? ' · <em>last run failed</em>' : x.last ? ` · last run <span data-ago="${x.last}"></span>` : ''}</small></span></li>`).join('')}</ul></section>` : ''}`;
      for (const x of el.querySelectorAll('[data-w]')) x.style.width = `${Math.round(Number(x.dataset.w) * 100)}%`;   // CSP: no inline style attributes
      tick();
      if (key) { const f = [...el.querySelectorAll('[data-key]')].find((x) => x.dataset.key === key); if (f) f.focus({ preventScroll: true }); }
    }
    async function load() {
      clearTimeout(timer);
      if (dead) return;
      if (!document.hidden || !v) {
        try {
          const d = await api(`/api/agents?v=${v}&p=${p}`);
          if (dead) return;
          skew = d.now - Date.now();
          el.classList.remove('ag-offline');
          if (d.live) { live = d.live; jobs = d.jobs; }
          if (d.past) past = d.past;
          if (d.live || d.past) { v = d.v; p = d.p; agents = live.filter((a) => a.kind !== 'chat').concat(past); draw(); }
        } catch (e) {
          if (dead || e.status === 401) return;
          if (v) el.classList.add('ag-offline'); else el.innerHTML = `<p class="empty">${esc(e.message)}</p>`;
        }
      }
      if (!dead) timer = setTimeout(load, 3000);
    }
    const onClick = (e) => {
      const b = e.target.closest('button');
      if (!b) return;
      if (b.dataset.open) { const a = agents.concat(live).find((x) => x.id === b.dataset.open); if (a) open.set(a.id, !isOpen(a)); draw(); }
      else if (b.dataset.filter) { filter = b.dataset.filter; draw(); }
      else if ('more' in b.dataset) { all = true; draw(); }
    };
    const onShow = () => { if (!document.hidden) load(); };
    el.addEventListener('click', onClick);
    document.addEventListener('visibilitychange', onShow);
    const clk = setInterval(tick, 1000);
    load();
    return { destroy() { dead = true; clearTimeout(timer); clearInterval(clk); el.removeEventListener('click', onClick); document.removeEventListener('visibilitychange', onShow); } };
  }
  return { mount };
})();
