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
      const secret = await crypto.subtle.importKey('raw', bytes(await hmac(base, 'jef-net-geheim:1')), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
      const cam = await crypto.subtle.importKey('raw', bytes(await hmac(base, 'jef-net-webcam:1')), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign', 'verify']);
      return { key, secret, cam, channel: hex(await crypto.subtle.digest('SHA-256', enc(await hmac(base, 'jef-net-token:1')))) };
    })());
    return made.get(code);
  }
  const sign = async (k, ...parts) => hex(await crypto.subtle.sign('HMAC', k.key, enc(parts.join('|'))));
  const real = (k, mac, ...parts) => /^[0-9a-f]{64}$/.test(mac || '') && crypto.subtle.verify('HMAC', k.key, bytes(mac), enc(parts.join('|')));

  // Webcam: which PC may watch. Offer and answer are signed (they hold the encryption fingerprints), so nobody can step in between.
  async function webcam() {
    if (!codes.length) return null;
    const k = await keys(codes[0]), own = { key: k.cam };
    return { channel: k.channel, sign: (...parts) => sign(own, ...parts), real: (mac, ...parts) => real(own, mac, ...parts) };
  }

  // What a command printed is only readable here: the server passes it on encrypted.
  async function decrypt(k, text) {
    const nonce = text.slice(0, 32), data = text.length > 32 ? bytes(text.slice(32)) : new Uint8Array();
    for (let from = 0; from * 32 < data.length; from += 256) {   // in batches: a screenshot has thousands of blocks
      const pads = await Promise.all(Array.from({ length: Math.min(256, Math.ceil(data.length / 32) - from) }, (_, i) => crypto.subtle.sign('HMAC', k.secret, enc(`${nonce}|${from + i}`))));
      pads.forEach((p, i) => { const pad = new Uint8Array(p), at = (from + i) * 32; for (let j = 0; j < 32 && at + j < data.length; j++) data[at + j] ^= pad[j]; });
    }
    return new TextDecoder().decode(data);
  }

  // ---------- what the PC allows: names only, the commands stay there (acties.ini) ----------
  // flags: b = ask for a spoken yes first, g = can open the PC, so by voice only after the face check
  const BASIC = [['lock', 'Pc op slot', ''], ['unlock', 'Pc openen', 'g'], ['toggle', 'Pc op slot of open', 'g']], LIST = 'jef-acties';
  const tidy = (l) => (Array.isArray(l) ? l : []).filter((a) => Array.isArray(a) && /^[a-z0-9][a-z0-9-]{0,23}$/.test(a[0])).slice(0, 40).map(([id, label, flags]) => ({ id, label: String(label || id).slice(0, 40), flags: String(flags) }));
  let actions = tidy(stored(LIST).lijst), have = '', old = false, fetching = false, changed = [];
  if (!actions.length) actions = tidy(BASIC);
  // Free commands: only when the owner switched them on at the PC (an extra line in its signed list). null = off.
  const tidyFree = (l) => { const f = (Array.isArray(l) ? l : []).find((a) => Array.isArray(a) && a[0] === '*vrij'); return f ? { term: String(f[1]), click: String(f[2]).includes('k'), box: String(f[2]).includes('2'), apps: (Array.isArray(f[3]) ? f[3] : []).map(String).slice(0, 60) } : null; };
  let free = tidyFree(stored(LIST).lijst);
  function setActions(l) { free = tidyFree(l); const n = tidy(l); if (JSON.stringify(n) === JSON.stringify(actions)) return; actions = n; for (const f of changed) f(); }
  async function fetchList(code, k, stamp) {
    if (fetching) return; fetching = true;
    try {
      const id = random(), a = await post({ kanaal: k.channel, id, t: 'lijst' }, 8000);
      if (!a || typeof a.lijst !== 'string' || code !== codes[0] || !(await real(k, a.mac, 'pc', 'lijst', id, a.lijst))) return;
      setActions(JSON.parse(a.lijst)); have = stamp; localStorage.setItem(LIST, JSON.stringify({ lijst: JSON.parse(a.lijst) }));
    } catch (_) {} finally { fetching = false; }
  }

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
    const before = old; old = !a.l;   // a PC with the previous version has no list
    if (old) { have = ''; setActions(BASIC); if (!before) for (const f of changed) f(); } else if (a.l !== have) fetchList(code, k, a.l);
    set(a.toestand);
    return { state: a.toestand, nonce: a.nonce, k };
  }
  let acting = 0;
  // want: 'open' | 'slot' | 'wissel' (the other one) | 'a:<name>' (an action from the PC's list).
  // -> { result: ok|fout|verlopen|wacht|onbekend|weg|slot|niets|oud|stil, did } or null when the PC cannot be reached. stil = sent, but no answer came back.
  async function act(want) {
    acting++;
    try {
      for (let i = 0; ; i++) {
        let now = await ask();
        if (!now && ['offline', 'weg'].includes(state)) { await new Promise((r) => setTimeout(r, 1200)); now = await ask(); }   // it may just be reconnecting
        if (!now) return null;
        const did = want === 'wissel' ? (now.state === 'open' ? 'slot' : 'open') : want;
        const own = did.startsWith('a:');
        if (own && old) return { result: 'oud', did };
        if (now.state === did) return { result: 'ok', did, already: true };
        const id = random(), a = await post({ kanaal: now.k.channel, id, t: 'doe', actie: did, nonce: now.nonce, mac: await sign(now.k, 'gsm', 'doe', id, did, now.nonce) }, 17000);
        if (!a || !(await real(now.k, a.mac, 'pc', 'doe', id, a.uitslag, a.toestand))) return own ? { result: 'stil', did } : null;
        set(a.toestand);
        if (a.uitslag !== 'verlopen' || i) return { result: a.uitslag, did };
      }
    } finally { acting--; }
  }

  // Only plain visible characters, so that what is on the screen is what runs. The same rule as on the PC.
  const isCommand = (c) => typeof c === 'string' && /^[!-~\u00c0-\u024f]([ -~\u00c0-\u024f]{0,998}[!-~\u00c0-\u024f])?$/.test(c);
  // Signs and sends exactly this command (with name: keep it as an action instead of running it).
  // mode: 'kijk' | 'kijk2' (nothing asked) | 'ja' (spoken yes and face) | 'klik' (a click on the PC). The PC decides what each allows; '' for an older PC. onWait('klik'|'bezig') while the PC is at it.
  // -> { result, out } or null when the PC cannot be reached
  async function command(cmd, name, onWait, stopped = () => false, mode = '') {
    if (!isCommand(cmd)) return { result: 'fout', out: '' };
    acting++;
    try {
      const now = await ask(); if (!now) return null;
      if (stopped()) return { result: 'gestopt', out: '' };
      const id = random(), parts = name ? ['bewaar', id, name, cmd] : mode ? ['vrij2', id, mode, cmd] : ['vrij', id, cmd];
      let ask_ = id, a = await post({ kanaal: now.k.channel, id, t: 'vrij', cmd, ...(name ? { naam: name } : {}), ...(mode && !name ? { modus: mode } : {}), nonce: now.nonce, mac: await sign(now.k, 'gsm', ...parts, now.nonce) }, 17000);
      for (let end = Date.now() + 125000, missed = 0; ;) {
        const good = a && typeof a.uit === 'string' && await real(now.k, a.mac, 'pc', 'vrij', ask_, a.uitslag, a.toestand, a.uit);
        if (good) { missed = 0; set(a.toestand); if (a.uitslag !== 'klik' && a.uitslag !== 'bezig') return { result: a.uitslag, out: a.uit ? await decrypt(now.k, a.uit) : '' }; onWait(a.uitslag); }
        else if (++missed > 4) return { result: 'stil', out: '' };
        if (Date.now() > end) return { result: 'stil', out: '' };
        await new Promise((r) => setTimeout(r, 1000));
        ask_ = random(); a = await post({ kanaal: now.k.channel, id: ask_, t: 'taak', taak: id }, 8000);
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
    clean, ask, act, command, webcam, isCommand, awake, poll, onActions(f) { changed.push(f); },
    get actions() { return actions; }, get old() { return old; }, get free() { return codes.length && !old ? free : null; }, onState(f) { listeners.push(f); f(state); },
    get state() { return state; }, get code() { return codes[0] || null; },
    get online() { return ['open', 'slot', 'onbekend'].includes(state); },
    setCode(c) { codes = c ? [c] : []; keep(); have = ''; old = false; localStorage.removeItem(LIST); setActions(BASIC); set(c ? 'laden' : 'geen'); return c ? ask() : null; },
  };
})();
