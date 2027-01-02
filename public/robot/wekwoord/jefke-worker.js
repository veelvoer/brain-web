'use strict';
// Hears "hey Jefke" on the phone itself, by its sound (kws.js), and learns one voice (leer.js). No speech to text; no sound ever leaves this worker or this phone.
// In:  { stream } the microphone itself, or { port } from ear-tap.js, or { audio: Float32Array 16 kHz mono, at }
//      { fresh, strict } (the microphone was just opened; strict: his own voice is in the room) | { leer: 'begin' | 'zin' | 'praat' | 'klaar' | 'stop' | 'vergeet' }
// Out: { ready } | { wake, score } | { stat: { rtf, top, level, lag, lost } } (twice a second, numbers only) | { stem: null | { of, heard } } | { leer, ok, ... } | { error }
importScripts('kws.js?v=2', 'leer.js?v=1');
// One clear peak is enough. Somebody who was just not understood says it again: the second time within 5 s less is enough.
// Only a clear second peak counts: a lower second try fired on sustained whistles and music (a tone sweep peaked at 0.6 then 0.88 in the tests).
// Sensitivity (page slider, 0..100, 50 = the tested default): moves SURE between 0.99 and 0.95; the second try and the near mark follow it.
let SURE = 0.97, AGAIN = 0.93, NEAR = 0.8, STRICT = 0.99, ZERO = Math.log(SURE / (1 - SURE));
const MODEL = 'jefke.bin?v=1';
function sens(v) { const x = Math.min(1, Math.max(0, v)); SURE = 0.99 - 0.04 * x; AGAIN = SURE - 0.04; NEAR = SURE - 0.17; ZERO = Math.log(SURE / (1 - SURE)); sure2 = me ? prob(me.p.strict - me.p.limit + ZERO) : STRICT; }
let kws = null, raw = null, strict = false, rest = 0, skip = 0, n = 0, near = -1e9;   // n: steps of 20 ms
let me = null, score = null, sure2 = STRICT;   // me: what was learned of your voice
let spent = 0, heard = 0, top = 0, level = 0, since = 0;
const prob = (s) => 1 / (1 + Math.exp(-s));
function step(p) {
  n++; if (skip > 0) { skip--; return; }   // the first moment of an open microphone
  if (learn) { if (p > learn.top) { learn.top = p; learn.at = got; } return; }
  if (score) p = prob(score() - me.p.limit + ZERO);   // your own limit sits at 90%
  if (p > top) top = p;
  if (rest > 0) { rest--; return; }
  const ago = n - near;
  if (p >= (strict ? sure2 : SURE) || (!strict && p >= AGAIN && ago >= 35 && ago <= 250)) { rest = 75; near = -1e9; postMessage({ wake: true, score: p }); return; }
  if (p >= NEAR && ago > 35) near = n;
}
function sound({ audio: a, at }) {
  if (!kws) return;
  if (!since) since = Date.now() - a.length / 16;
  const t = performance.now(); keep(a); kws.feed(a, step); spent += performance.now() - t; heard += a.length / 16;
  for (let i = 0; i < a.length; i += 8) level = Math.max(level, Math.abs(a[i]));
  if (heard >= 500) { const wall = Date.now() - since; postMessage({ stat: { rtf: spent / heard, top, level, lag: Math.max(0, Date.now() - at), lost: Math.max(0, 1 - heard / wall) } }); since = Date.now(); spent = heard = top = level = 0; }
}

// ---------- the microphone without the detour over an AudioContext: that one drops pieces of sound when the phone is busy ----------
// Any rate -> 16 kHz, with a proper filter so that high tones do not fold back.
function resampler(rate) {
  const gcd = (a, b) => (b ? gcd(b, a % b) : a), G = gcd(rate, 16000), up = 16000 / G, down = rate / G, half = Math.ceil(16 * Math.max(1, rate / 16000)), fc = Math.min(1, 16000 / rate) * 0.95;
  const bank = Array.from({ length: up }, (_, p) => { const h = new Float32Array(2 * half); let s = 0; for (let i = 0; i < 2 * half; i++) { const x = i - half + 1 - p / up, y = x * fc; h[i] = (Math.abs(y) < 1e-9 ? 1 : Math.sin(Math.PI * y) / (Math.PI * y)) * (0.5 + 0.5 * Math.cos(Math.PI * Math.max(-1, Math.min(1, x / half)))); s += h[i]; } return h.map((v) => v / s); });
  let rest = new Float32Array(2 * half), at = half, phase = 0;
  return (x) => {
    const b = new Float32Array(rest.length + x.length); b.set(rest); b.set(x, rest.length); const o = [];
    while (at + half < b.length) { const h = bank[phase], q = at - half + 1; let s = 0; for (let i = 0; i < h.length; i++) s += h[i] * b[q + i]; o.push(s); phase += down; at += (phase / up) | 0; phase %= up; }
    const cut = Math.max(0, at - half); rest = b.slice(cut); at -= cut; return Float32Array.from(o);
  };
}
async function listen(stream) {
  const r = stream.getReader(); let f = null, rate = 0, buf = null;
  for (;;) {
    const { done, value: d } = await r.read(); if (done) return;
    if (d.sampleRate !== rate) { rate = d.sampleRate; f = rate === 16000 ? (x) => x.slice() : resampler(rate); }
    if (!buf || buf.length !== d.numberOfFrames) buf = new Float32Array(d.numberOfFrames);
    d.copyTo(buf, { planeIndex: 0, format: 'f32-planar' }); d.close();
    sound({ audio: f(buf), at: Date.now() });
  }
}

// ---------- learning your voice ----------
const RING = 16000 * 6, BLOCK = 320, ring = new Float32Array(RING); let got = 0;   // got: samples so far
let learn = null, takes = [], talk = null, sum = 0, inBlock = 0; const loud = [];
const cut = (from, to) => { from = Math.max(from, got - RING + 1, 0); const o = new Float32Array(Math.max(0, to - from)); for (let i = 0; i < o.length; i++) o[i] = ring[(from + i) % RING]; return o; };
function keep(a) { for (let i = 0; i < a.length; i++) { ring[got++ % RING] = a[i]; sum += a[i] * a[i]; if (++inBlock === BLOCK) { const v = Math.sqrt(sum / BLOCK); sum = inBlock = 0; loud.push(v); if (loud.length > 150) loud.shift(); if (learn) block(v); } } }
const answer = (m) => { learn = learn && { what: 'wacht', top: 0, at: 0 }; postMessage(m); };
function block(v) {
  const l = learn; if (l.what !== 'zin' && l.what !== 'praat') return;
  l.n++; const floor = [...loud].sort((x, y) => x - y)[Math.floor(loud.length * 0.15)] || 0, on = v > Math.max(floor * 2.5, 6e-4);
  if (l.what === 'praat') {
    if (on) l.voice++; l.parts.push(cut(got - BLOCK, got)); if (l.n % 50 === 0) postMessage({ leer: 'tel', s: l.n / 50 });
    if (l.n < 700) return;
    const all = new Float32Array(l.parts.length * BLOCK); l.parts.forEach((p, i) => all.set(p, i * BLOCK));
    if (l.voice < 150) return answer({ leer: 'praat', ok: false });
    talk = raw.bandsOf(all); return answer({ leer: 'praat', ok: true });
  }
  if (on) { l.run++; l.quiet = 0; if (l.run >= 3) { if (!l.from) l.from = got - 3 * BLOCK; l.to = got; } } else { l.run = 0; l.quiet++; }
  const take = (from, to) => { const start = Math.max(0, got - RING + 1, from - 19200), a = cut(start, got), x = JefLeer.variants(a, to - start); takes.push({ bands: x.audio.map((y) => raw.bandsOf(y)), end: x.end }); answer({ leer: 'zin', ok: true, n: takes.length, zeker: l.top }); };
  if (l.from && l.quiet >= 27) {
    const ms = (l.to - l.from) / 16;
    if (ms >= 280 && ms <= 1900) return take(l.from, l.to);
    if (ms > 1900) return answer({ leer: 'zin', ok: false, why: 'lang' });
    l.from = l.to = 0;   // a click or a tap
  }
  if (l.n < 325) return;   // 6.5 s: a noisy room hides where the word ends; then the network says where it was
  if (l.top > 0.5 && got - l.at < RING - 32000 && got - l.at > 8000) return take(l.at - 12800, l.at - 1600);
  answer({ leer: 'zin', ok: false, why: l.from ? 'lawaai' : 'stil' });
}
const file = async (u) => { const r = await fetch(u); if (!r.ok) throw new Error(u + ' ' + r.status); return r.arrayBuffer(); };
async function train() { return JefLeer.train(raw, JefLeer.basis(await file('basis.bin?v=1')), takes, talk); }
const use = (m) => { me = m; score = m && JefLeer.scorer(kws, m.p); sure2 = m ? prob(m.p.strict - m.p.limit + ZERO) : STRICT; postMessage({ stem: m && { of: m.p.of, heard: m.p.heard } }); };
// Kept in the storage of this browser only (IndexedDB): bands and numbers, no recording.
const db = () => new Promise((ok, no) => { const r = indexedDB.open('jef-stem', 1); r.onupgradeneeded = () => r.result.createObjectStore('stem'); r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); });
const store = async (how, f) => { const d = await db(); try { return await new Promise((ok, no) => { const t = d.transaction('stem', how), q = f(t.objectStore('stem')); t.oncomplete = () => ok(q.result); t.onerror = t.onabort = () => no(t.error); }); } finally { d.close(); } };
async function command(c) {
  if (c === 'begin') { takes = []; talk = null; learn = { what: 'wacht', top: 0, at: 0 }; }
  else if (c === 'stop') { learn = null; takes = []; talk = null; }
  else if (c === 'zin') learn = { what: 'zin', n: 0, run: 0, quiet: 0, from: 0, to: 0, top: 0, at: 0 };
  else if (c === 'praat') learn = { what: 'praat', n: 0, voice: 0, parts: [], top: 0, at: 0 };
  else if (c === 'vergeet') { use(null); await store('readwrite', (s) => s.delete('ik')); postMessage({ leer: 'vergeten', ok: true }); }
  else if (c === 'klaar') {
    const p = await train(), m = { model: MODEL, p, takes, talk }; let kept = true;
    try { await store('readwrite', (s) => s.put(m, 'ik')); } catch (_) { kept = false; }
    learn = null; takes = []; talk = null; use(m); postMessage({ leer: 'klaar', ok: true, heard: p.heard, of: p.of, kept });
  }
}
onmessage = ({ data }) => {
  if (data.sens !== undefined) sens(+data.sens / 100);   // from the settings page: 0..100
  if (data.fresh) { if (kws) kws.reset(); strict = !!data.strict; rest = 0; skip = 10; since = 0; spent = heard = top = level = 0; loud.length = 0; }   // near stays: the microphone may close between two tries
  if (data.stream) listen(data.stream).catch((e) => postMessage({ mic: String((e && e.message) || e) }));
  if (data.port) data.port.onmessage = (e) => sound(e.data);
  if (data.audio) sound(data);
  if (data.leer) command(data.leer).catch((e) => { learn = null; postMessage({ leer: data.leer, ok: false, why: String((e && e.message) || e) }); });
};
(async () => {
  const b = await file(MODEL); kws = self.JefKws(b); raw = self.JefKws(b);
  try {
    const m = await store('readonly', (s) => s.get('ik'));
    if (m && m.model !== MODEL) { takes = m.takes; talk = m.talk; m.p = await train(); m.model = MODEL; takes = []; talk = null; await store('readwrite', (s) => s.put(m, 'ik')); }   // the network was renewed: learn again from what was kept
    use(m || null);
  } catch (e) { console.warn('stem:', e && e.message); }
  postMessage({ ready: true });
})().catch((e) => postMessage({ error: String((e && e.message) || e) }));
