'use strict';
// Read-only overview of Hermes AI agents for the signed-in owner (opt-in: AGENTS_HOME=/home/you/.hermes).
// Never serves raw logs: only whitelisted fields leave this file, and every free text goes through redact().
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const MASK = '•••';
const RULES = [
  [/-----BEGIN [^-]+-----[\s\S]*?(-----END [^-]+-----|$)/g, MASK],
  [/\b([a-z][a-z0-9+.-]*:\/\/)[^\s\/@]+@/gi, `$1${MASK}@`],
  [/([?&#][\w.-]*(?:token|key|secret|sig|signature|code|auth|pass|password|session)[\w.-]*=)[^\s&#"')]+/gi, `$1${MASK}`],
  [/\b(authorization|cookie|set-cookie)(["']?\s*[:=]\s*).*/gi, `$1$2${MASK}`],
  [/\b(bearer|basic)\s+[\w.~+\/=-]{6,}/gi, `$1 ${MASK}`],
  [/\b(?:sk|pk|rk)[-_][\w-]{4,}/g, MASK],
  [/\b(?:gh[pousr]_|github_pat_|glpat-|xox[a-z]-|xapp-|hf_|npm_|pypi-|AKIA|ASIA|AIza|ya29\.|GOCSPX-|dop_v1_|tskey-|scrypt\$)[\w.$\/+=-]*/g, MASK],
  [/\beyJ[\w-]{5,}[\w.-]*/g, MASK],
  [/\b\d{6,12}:[\w-]{20,}/g, MASK],
  [/\b([A-Z][A-Z0-9]*_[A-Z0-9_]+|[A-Z]{4,})(\s*=\s*)("[^"]*"|'[^']*'|[^\s,;]+)/g, `$1$2${MASK}`],
  [/((?:pass(?:word|wd|phrase)?|wachtwoord|token|secret|api[ _-]?key|sleutel|private[ _-]?key|\bkey|client[ _-]?secret|credentials?|pin(?:code)?|otp|hash)["'`]?\s*(?:=|:|\bis\b)\s*)("[^"]*"|'[^']*'|`[^`]*`|[^\s,;]+)/gi, `$1${MASK}`],
  [/[\w.+-]+@[\w-]+\.[\w.-]+/g, MASK],
  [/(?<![\w\/])(?=[\w+=-]*\d)(?=[\w+=-]*[A-Za-z])[A-Za-z0-9_+=-]{24,}/g, MASK],
  [/\b[0-9a-f]{32,}\b/gi, MASK],
  [/(?<![\w.])\+?\d(?:[ .\/-]?\d){8,}(?![\w])/g, MASK],
];
function redact(s, max = 240) {
  let t = String(s == null ? '' : s).replace(/[\u0000-\u001f\u007f]+/g, ' ');
  for (const [re, to] of RULES) t = t.replace(re, to);
  t = t.replace(/\/home\/[\w.-]+/g, '~').replace(/\*\*|`/g, '').replace(/\s+/g, ' ').trim();
  return t.length > max ? t.slice(0, max - 1).trimEnd() + '…' : t;
}

/* ---------- what an agent did, in plain words (arguments are only classified, never shown) ---------- */
const SAFE_FILE = /(?:^|\/)([A-Za-z][\w-]{0,40}\.(?:js|mjs|ts|css|html|py|md|rs|json|sh|ino|cpp|h|toml|svg|scad))$/;
function describe(tool, arg) {
  const a = arg || '';
  const file = (SAFE_FILE.exec(a.trim()) || [])[1];
  switch (tool) {
    case 'skill_view': { const m = /^([a-z0-9][a-z0-9-]{1,50})(?:\s|$)/.exec(a); return ['read', m ? `Read the ${m[1]} skill` : 'Read a skill']; }
    case 'skills_list': case 'tool_search': case 'tool_describe': return ['read', 'Looked up tools'];
    case 'read_file': return ['read', file ? `Read ${file}` : 'Read a file'];
    case 'search_files': return ['read', 'Searched files'];
    case 'web_search': return ['read', 'Searched the web'];
    case 'web_extract': return ['read', 'Read a web page'];
    case 'write_file': return ['build', file ? `Wrote ${file}` : 'Wrote a file'];
    case 'patch': return ['build', file ? `Edited ${file}` : 'Edited a file'];
    case 'execute_code': return ['build', 'Ran a script'];
    case 'vision_analyze': return ['check', 'Looked at an image'];
    // the browser label is a sentence written for the user, unlike other arguments
    case 'browser_exec': return ['check', /^[A-Z][a-z]+ [\w ,'()&-]{4,80}\.{0,3}$/.test(a) ? redact(a, 90) : 'Used the browser'];
    case 'skill_manage': return ['wrap', 'Saved what it learned'];
    case 'terminal':
      if (/git .*(push|commit)|systemctl.*restart|rsync|deploy/i.test(a)) return ['publish', 'Published changes'];
      if (/\b(test|pytest|--check|curl|lint|simulate)\b/i.test(a)) return ['check', 'Ran checks'];
      if (/^(date|ls|cat|grep|rg|find|head|tail|sed -n|git (log|status|diff|show)|which|wc|file|stat)\b/.test(a)) return ['read', 'Looked through files'];
      return ['build', 'Ran a command'];
    default: return ['build', /^[a-z_]{2,40}$/.test(tool) ? `Used ${tool.replace(/_/g, ' ')}` : 'Used a tool'];
  }
}
const PHASES = [['brief', 'Read the brief'], ['read', 'Look into it'], ['build', 'Build'], ['check', 'Check the result'], ['publish', 'Publish'], ['report', 'Report back']];
// Steps guessed from what the agent was seen doing. Order only moves forward, so ticks never disappear.
function deriveSteps(events, status) {
  const order = PHASES.map((p) => p[0]);
  const seen = new Set(['brief']);
  let at = 0, built = false;
  for (const e of events) {
    let ph = e.phase;
    if (!ph || ph === 'wrap') continue;
    if (ph === 'build') built = true;
    if ((ph === 'check' || ph === 'publish') && !built) ph = 'read';
    seen.add(ph);
    at = Math.max(at, order.indexOf(ph));
  }
  const out = [];
  PHASES.forEach(([k, title], i) => {
    if (status === 'done') { if (seen.has(k) || k === 'report') out.push({ title, state: 'done' }); return; }
    if (i <= at && !seen.has(k)) return;
    if (i > at && k === 'publish') return;   // not every job publishes
    out.push({ title, state: i < at ? 'done' : i === at ? (status === 'running' ? 'active' : 'stopped') : 'todo' });
  });
  return out;
}

/* ---------- plan files: <AGENTS_HOME>/agent-plans/*.json|*.md ---------- */
const STATE = { done: 'done', completed: 'done', x: 'done', active: 'active', in_progress: 'active', doing: 'active', '~': 'active', '>': 'active', failed: 'failed', skipped: 'skipped', '-': 'skipped' };
const norm = (s) => String(s || '').toLowerCase().replace(/\s+/g, ' ').trim();
function parsePlan(text, isJson) {
  let goal = '', id = '', steps = [];
  if (isJson) {
    const j = JSON.parse(text);
    goal = j.goal; id = String(j.id || '');
    steps = (Array.isArray(j.steps) ? j.steps : []).map((s) => (typeof s === 'string' ? { title: s } : s || {}));
  } else {
    for (const line of text.split('\n')) {
      const g = /^(?:#\s+|goal:\s*)(.+)/i.exec(line);
      if (g && !goal) goal = g[1];
      const m = /^\s*(?:[-*]|\d+\.)\s+\[(.)\]\s+(.+)/.exec(line);
      if (m) steps.push({ title: m[2], status: m[1].toLowerCase() });
    }
  }
  return { goal: norm(goal), id, steps: steps.slice(0, 30).map((s) => ({ title: redact(s.title, 140), state: STATE[String(s.status || '').toLowerCase()] || 'todo' })).filter((s) => s.title) };
}

const stamp = (s) => { const t = Date.parse(String(s || '').replace(' ', 'T')); return Number.isFinite(t) ? t : 0; };
// Reads a transcript into safe events only; tool output is dropped here and never kept.
function parseLog(text, startMs) {
  const events = [];
  let day = new Date(startMs); day.setHours(0, 0, 0, 0);
  let last = startMs, status = '', secs = 0, summary = '';
  const pending = new Map();
  for (const line of text.split('\n')) {
    const m = /^(\d\d):(\d\d):(\d\d) (\w+) *\| (.*)$/.exec(line);
    if (!m) continue;
    const d = new Date(day); d.setHours(+m[1], +m[2], +m[3]);
    if (d.getTime() < last - 12 * 3600e3) { day.setDate(day.getDate() + 1); d.setDate(d.getDate() + 1); }
    const at = d.getTime(); last = Math.max(last, at);
    if (m[4] === 'tool') {
      const t = /^-> ([a-z_]+)(?:\((.*)\)?)?$/i.exec(m[5]);
      if (!t) continue;
      const [phase, label] = describe(t[1], (t[2] || '').replace(/\)$/, ''));
      const e = { at, tool: t[1], text: label, phase, state: 'busy' };
      events.push(e);
      if (!pending.has(t[1])) pending.set(t[1], []);
      pending.get(t[1]).push(e);
    } else if (m[4] === 'result') {
      const t = /^([a-z_]+) (\w+)(?: ([\d.]+)s)?/i.exec(m[5]);
      const e = t && (pending.get(t[1]) || []).shift();
      if (e) { e.state = t[2] === 'ok' ? 'ok' : 'failed'; e.secs = Number(t[3]) || 0; }
    } else if (m[4] === 'assistant') {
      events.push({ at, tool: '', text: redact(m[5].replace(/ …\(\+\d+ chars\)$/, ' …'), 220), state: 'said' });
    } else if (m[4] === 'final') {
      const f = /status=(\w+)(?: duration=([\d.]+)s summary: (.*))?/.exec(m[5]);
      if (f && !status) { status = f[1]; secs = Number(f[2]) || 0; summary = redact((f[3] || '').replace(/ …\(\+\d+ chars\)$/, ' …'), 420); }
    }
  }
  return { events, last, status, secs, summary };
}

const mapStatus = (s) => (/^(running|pending|queued)$/.test(s) ? 'running' : /^(completed|done|ok|success)$/.test(s) ? 'done' : /^(interrupted|cancelled|canceled|stopped)$/.test(s) ? 'stopped' : 'failed');
const model = (s) => (/^[\w.:\/-]{1,60}$/.test(s || '') ? s : '');

function createAgents({ home, bad, sendJson }) {
  const live = path.join(home, 'cache/delegation/live');
  const plansDir = path.join(home, 'agent-plans');
  const logs = new Map();   // file -> { key, data }
  let snap = null;

  const readSmall = (f, max = 1024 * 1024) => {
    const st = fs.lstatSync(f);
    if (!st.isFile() || st.size > max) throw new Error('skipped');   // no symlinks, no giants
    return { text: fs.readFileSync(f, 'utf8'), st };
  };
  function log(file, startMs) {
    const st = fs.lstatSync(file), key = `${st.size}:${st.mtimeMs}`, hit = logs.get(file);
    if (hit && hit.key === key) return hit.data;
    const data = parseLog(readSmall(file, 4 * 1024 * 1024).text, startMs);
    logs.set(file, { key, data });
    return data;
  }
  function plans() {
    let names = [];
    try { names = fs.readdirSync(plansDir).filter((n) => /^[\w.-]{1,120}\.(json|md)$/.test(n)).slice(0, 400); } catch { return []; }
    const out = [];
    for (const n of names) {
      try {
        const { text, st } = readSmall(path.join(plansDir, n), 64 * 1024);
        const p = parsePlan(text, n.endsWith('.json'));
        if (p.steps.length) out.push({ ...p, name: n.replace(/\.\w+$/, ''), m: st.mtimeMs });
      } catch { /* half-written or invalid: ignore until the next look */ }
    }
    return out.sort((a, b) => b.m - a.m);
  }
  // Main chats and scheduled agents from the Hermes database: only names, times, counts and tool names are selected, never message text.
  const sessionTools = new Map();
  function database(now) {
    const out = { states: new Map(), chats: [], cron: [] };
    let db;
    try {
      db = new (require('node:sqlite').DatabaseSync)(path.join(home, 'state.db'), { readOnly: true });
      for (const r of db.prepare('select delegation_id id, state from async_delegations').all()) out.states.set(r.id, r.state);
      const rows = db.prepare(`select id, source, model, title, started_at s, ended_at e, end_reason r, last_activity_at l, tool_call_count c from sessions
        where source not in ('subagent', 'tool') and max(started_at, coalesce(last_activity_at, 0)) > ? order by max(started_at, coalesce(last_activity_at, 0)) desc limit 40`).all(now / 1000 - 7 * 86400);
      const q = db.prepare("select tool_name t, timestamp a from messages where session_id = ? and role = 'tool' order by id desc limit 200");
      for (const r of rows) {
        const cron = r.source === 'cron', start = r.s * 1000, last = Math.max(r.l || 0, r.s) * 1000;
        if (!cron && !r.c) continue;   // opened but never used
        const key = `${r.c}:${last}`;
        let hit = sessionTools.get(r.id);
        if (!hit || hit.key !== key) {
          hit = { key, events: q.all(r.id).reverse().map((m) => { const [phase, text] = describe(String(m.t || ''), ''); return { at: Math.round(m.a * 1000), tool: String(m.t || '').replace(/[^\w]/g, '').slice(0, 40), text, phase, state: 'ok', secs: 0 }; }) };
          sessionTools.set(r.id, hit);
        }
        const status = cron ? (r.e ? (r.r === 'cron_complete' ? 'done' : 'failed') : now - last > 3600e3 ? 'stopped' : 'running') : !r.e && now - last < 3 * 60e3 ? 'busy' : 'idle';
        const steps = cron ? deriveSteps(hit.events, status) : [];
        const a = { id: 's-' + crypto.createHash('sha1').update(r.id).digest('hex').slice(0, 12), kind: cron ? 'cron' : 'chat', title: redact(String(r.title || '').replace(/ · \w+ \d+ [\d:]+$/, ''), 160) || (cron ? 'Scheduled agent' : 'Chat'),
          source: /^[a-z]{2,20}$/.test(r.source) ? r.source : '', model: model(r.model), status, start: Math.round(start), end: r.e ? Math.round(r.e * 1000) : 0, last: Math.round(last), planned: false, steps,
          done: steps.filter((x) => x.state === 'done').length, total: steps.length, tools: r.c || 0, summary: '', activity: hit.events.slice(-10).reverse().map(({ at, tool, text, state, secs }) => ({ at, tool, text, state, secs })) };
        (cron ? out.cron : out.chats).push(a);
      }
    } catch (e) { if (!warned) { warned = true; console.error('agents: Hermes database not readable:', e.message); } } finally { if (db) db.close(); }
    return out;
  }
  let warned = false;
  function jobs() {
    try {
      const j = JSON.parse(readSmall(path.join(home, 'cron/jobs.json'), 4 * 1024 * 1024).text);
      return (Array.isArray(j) ? j : j.jobs || []).filter((x) => x && x.enabled).slice(0, 60).map((x) => ({
        name: redact(x.name, 80), every: x.schedule && x.schedule.kind === 'interval' ? Number(x.schedule.minutes) || 0 : 0, script: !!x.no_agent,
        next: Date.parse(x.next_run_at) || 0, last: Date.parse(x.last_run_at) || 0, ok: x.last_status == null ? null : x.last_status === 'ok',
      })).sort((a, b) => a.next - b.next);
    } catch { return []; }
  }

  function build() {
    const now = Date.now(), out = [], allPlans = plans(), { states, chats, cron } = database(now);
    let dirs = [];
    try { dirs = fs.readdirSync(live).filter((d) => /^deleg_[\w-]{1,60}$/.test(d)); } catch { /* none yet */ }
    for (const d of dirs) {
      let man;
      try { man = JSON.parse(readSmall(path.join(live, d, 'manifest.json')).text); } catch { continue; }
      const start = stamp(man.started);
      for (const t of Array.isArray(man.tasks) ? man.tasks : []) {
        const i = Number(t.index);
        if (!Number.isInteger(i) || i < 0 || i > 500) continue;
        let l = { events: [], last: start, status: '', secs: 0, summary: '' };
        try { l = log(path.join(live, d, `task-${i}.log`), start); } catch { /* no transcript yet */ }
        let status = mapStatus(l.status || t.status || 'running');
        if (status === 'running' && states.has(d) && mapStatus(states.get(d)) !== 'running') status = 'stopped';
        const id = `${d}-${i}`, goal = norm(t.goal);
        const end = status === 'running' ? 0 : l.secs ? start + l.secs * 1000 : stamp(man.completed) || l.last;
        const plan = allPlans.find((p) => p.id === id || p.name === id || (man.tasks.length === 1 && (p.id === d || p.name === d)))
          || allPlans.find((p) => p.goal && p.goal === goal && p.m > start - 15 * 60e3 && (!end || p.m < end + 15 * 60e3));
        const steps = plan ? plan.steps.map((s) => ({ ...s })) : deriveSteps(l.events, status);
        if (status !== 'running') for (const s of steps) if (s.state === 'active') s.state = status === 'done' ? 'done' : 'stopped';
        out.push({
          id, kind: 'agent', title: redact(t.goal, 260), model: model(t.model || man.model), status, start, end, last: l.last,
          planned: !!plan, steps, done: steps.filter((s) => s.state === 'done' || s.state === 'skipped').length, total: steps.length,
          tools: l.events.filter((e) => e.tool).length, summary: l.summary,
          activity: l.events.slice(-14).reverse().map(({ at, tool, text, state, secs }) => ({ at, tool, text, state, secs })),
        });
      }
    }
    const list = out.concat(cron).sort((a, b) => (b.status === 'running') - (a.status === 'running') || b.start - a.start || a.id.localeCompare(b.id)).slice(0, 200);
    return { live: list.filter((a) => a.status === 'running').concat(chats), past: list.filter((a) => a.status !== 'running'), jobs: jobs() };
  }
  function snapshot() {
    if (snap && Date.now() - snap.at < 1500) return snap;
    const { live: now, past, jobs: planned } = build();
    const hash = (x) => crypto.createHash('sha1').update(JSON.stringify(x)).digest('hex').slice(0, 12);
    snap = { at: Date.now(), live: now, past, jobs: planned, v: hash([now, planned]), p: hash(past) };
    return snap;
  }
  // The caller has already checked the login. Request input is only compared with known values, never used as a path.
  return {
    handle(req, res, url) {
      if (req.method !== 'GET') throw bad('Read only', 405);
      const s = snapshot();
      const out = { v: s.v, p: s.p, now: Date.now(), running: s.live.filter((a) => a.status === 'running').length };
      if (url.searchParams.get('brief')) return sendJson(res, 200, { ...out, first: (s.live.find((a) => a.status === 'running') || {}).title || '' });
      // the long finished list is only sent when it changed, which keeps polling light on a phone
      if (url.searchParams.get('v') !== s.v) { out.live = s.live; out.jobs = s.jobs; }
      if (url.searchParams.get('p') !== s.p) out.past = s.past;
      return sendJson(res, 200, out);
    },
  };
}
module.exports = { createAgents, redact, describe, deriveSteps, parsePlan, parseLog };
