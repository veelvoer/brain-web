'use strict';
// The PC over the internet: no lamp or Bluetooth needed. The daemon on the PC calls in to this site and the server passes messages on.
// Both sides sign with a key made from the pairing code; the code itself is never sent. See pclink.js (server) and jef_nfc.py (PC).
window.JefNet = (() => {
  const STORE = 'jef-koppel', enc = (t) => new TextEncoder().encode(t);
  const hex = (b) => [...new Uint8Array(b)].map((v) => v.toString(16).padStart(2, '0')).join('');
  const random = () => hex(crypto.getRandomValues(new Uint8Array(16)));
  const clean = (t) => { const c = String(t || '').toUpperCase().replace(/[^0-9A-Z]/g, '').replace(/O/g, '0').replace(/[IL]/g, '1'); return /^[0-9A-HJKMNP-TV-Z]{16}$/.test(c) ? c : null; };
  const stored = (k) => { try { return JSON.parse(localStorage.getItem(k)) || {}; } catch (_) { return {}; } };
  // One code for everything. Codes typed earlier for the card or the face still count: whichever the PC answers to wins.
  let codes = [...new Set((clean(stored(STORE).code) ? [STORE] : ['jef-nfc', 'jef-gezicht']).map((k) => clean(stored(k).code)).filter(Boolean))];
  const keep = () => { if (codes.length) localStorage.setItem(STORE, JSON.stringify({ code: codes[0] })); else localStorage.removeItem(STORE); };

  // ---------- signing ----------
  const hmac = async (raw, text) => hex(await crypto.subtle.sign('HMAC', await crypto.subtle.importKey('raw', raw, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']), enc(text)));
  const bytes = (h) => Uint8Array.from(h.match(/../g), (x) => parseInt(x, 16));
  const made = new Map();
  function keys(code) {
    if (!made.has(code)) made.set(code, (async () => {
      const base = await crypto.subtle.digest('SHA-256', enc('jef-gezicht-sleutel:' + code));
      const key = await crypto.subtle.importKey('raw', bytes(await hmac(base, 'jef-net-sleutel:1')), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign', 'verify']);
      return { key, channel: hex(await crypto.subtle.digest('SHA-256', enc(await hmac(base, 'jef-net-token:1')))) };
    })());
    return made.get(code);
  }
  const sign = async (k, ...parts) => hex(await crypto.subtle.sign('HMAC', k.key, enc(parts.join('|'))));
  const real = (k, mac, ...parts) => /^[0-9a-f]{64}$/.test(mac || '') && crypto.subtle.verify('HMAC', k.key, bytes(mac), enc(parts.join('|')));

  // ---------- questions to the PC ----------
  // state: geen (not paired) | laden | login | weg (no internet) | offline (PC) | open | slot | onbekend
  let state = codes.length ? 'laden' : 'geen', listeners = [];
  function set(s) { if (s === state) return; state = s; for (const f of listeners) f(s); }
  async function post(body, ms) {
    const stop = new AbortController(), timer = setTimeout(() => stop.abort(), ms);
    try {
      const r = await fetch('/api/jef', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'brain' }, body: JSON.stringify(body), signal: stop.signal });
      if (r.status === 401) { set('login'); return null; }
      if (!r.ok) { set('weg'); return null; }
      const j = await r.json();
      if (j.offline) { set('offline'); return null; }
      return j;
    } catch (_) { set('weg'); return null; } finally { clearTimeout(timer); }
  }
  // Fresh, signed state plus a one-time number for the next action; null when the PC cannot be reached.
  async function ask() {
    const code = codes[0]; if (!code) return null;
    const k = await keys(code), id = random(), a = await post({ kanaal: k.channel, id, t: 'vraag' }, 8000);
    if (code !== codes[0]) return null;
    if (!a) { if (state === 'offline' && codes.length > 1) codes.push(codes.shift()); return null; }
    if (!(await real(k, a.mac, 'pc', 'vraag', id, a.toestand, a.nonce))) { set('offline'); return null; }
    if (codes.length > 1) { codes = [code]; keep(); }
    set(a.toestand);
    return { state: a.toestand, nonce: a.nonce, k };
  }
  let acting = 0;
  // want: 'open' | 'slot' | 'wissel' (the other one). -> { result: ok|fout|verlopen|wacht|onbekend, did } or null when the PC cannot be reached.
  async function act(want) {
    acting++;
    try {
      for (let i = 0; ; i++) {
        let now = await ask();
        if (!now && ['offline', 'weg'].includes(state)) { await new Promise((r) => setTimeout(r, 1200)); now = await ask(); }   // it may just be reconnecting
        if (!now) return null;
        const did = want === 'wissel' ? (now.state === 'open' ? 'slot' : 'open') : want;
        if (now.state === did) return { result: 'ok', did, already: true };
        const id = random(), a = await post({ kanaal: now.k.channel, id, t: 'doe', actie: did, nonce: now.nonce, mac: await sign(now.k, 'gsm', 'doe', id, did, now.nonce) }, 17000);
        if (!a || !(await real(now.k, a.mac, 'pc', 'doe', id, a.uitslag, a.toestand))) return null;
        set(a.toestand);
        if (a.uitslag !== 'verlopen' || i) return { result: a.uitslag, did };
      }
    } finally { acting--; }
  }

  // ---------- keep the status fresh and the screen on while the page is open ----------
  let timer = 0;
  async function poll() {
    clearTimeout(timer);
    if (document.visibilityState !== 'visible') return;
    if (codes.length && !acting) await ask().catch(() => set('weg'));
    clearTimeout(timer); timer = setTimeout(poll, state === 'login' ? 15000 : 4000);
  }
  let lock = null;
  async function awake() {
    if (!navigator.wakeLock || lock || document.visibilityState !== 'visible') return;
    try { lock = await navigator.wakeLock.request('screen'); lock.addEventListener('release', () => { lock = null; setTimeout(awake, 1000); }); } catch (_) { lock = null; }
  }
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') { awake(); poll(); } });
  document.addEventListener('click', awake);
  addEventListener('online', poll);
  if (codes.length) awake();
  setTimeout(poll, 0);

  return {
    clean, ask, act, awake, poll, onState(f) { listeners.push(f); f(state); },
    get state() { return state; }, get code() { return codes[0] || null; },
    get online() { return ['open', 'slot', 'onbekend'].includes(state); },
    setCode(c) { codes = c ? [c] : []; keep(); set(c ? 'laden' : 'geen'); return c ? ask() : null; },
  };
})();
