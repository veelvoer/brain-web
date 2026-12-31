'use strict';
// Listens for "hey Jefke" on the phone itself (Vosk, small Dutch model). No sound and no text ever leaves this worker: it only says "wake".
// In:  { audio: Float32Array (16 kHz, mono), at: Date.now() }, also through a { port } from ear-tap.js | { fresh } (the microphone was just opened)
// Out: { ready } | { wake, score } | { stat: { rtf, top, level, lag } } (for the measuring screen: numbers only) | { slow } (this phone cannot keep up) | { error }
importScripts('vosk.js?v=1');
const RATE = 16000, FRAME = 320;   // 20 ms
// Jefke is not in the model's word list, "jef" + "ke" is. The other words are there to lose against: without them everything sounds like Jefke.
const GRAMMAR = ['hey jef ke', 'hé jef ke', 'hey', 'hé', 'jef', 'je', 'ke', 'even', 'heb', 'geef', 'chef', 'jeff', 'efkes', 'de', 'het', 'een', 'en', 'ik', 'hey schatje', 'stef ke', 'schatje', 'kom', 'eens', 'stef', 'sofie', 'nee', 'wat', 'dat', 'is', 'van', '[unk]'];
const SURE = 0.5;
const MODEL = 'model.tar.gz?v=1', STORE = 'jef-wekwoord';
// The model (27 MB) is downloaded only once.
const net = self.fetch.bind(self);
self.fetch = async (url, o) => {
  if (!String(url).endsWith(MODEL) || !self.caches) return net(url, o);
  const box = await caches.open(STORE), kept = await box.match(url);
  if (kept) return kept;
  for (const k of await box.keys()) await box.delete(k);   // an older version
  const r = await net(url, { cache: 'no-store' });
  if (r.ok) try { await box.put(url, r.clone()); } catch (_) {}   // storage full: next time again
  return r;
};
let vosk = null, rec = null, buf = 0, room = 0;

async function load() {
  vosk = await worker_code.load();
  vosk.SetLogLevel(-1);
  const at = '/model';
  await vosk.downloadAndExtract(new URL(MODEL, location.href).href, at);
  const model = new vosk.Model(at);
  rec = new vosk.Recognizer(model, RATE, JSON.stringify(GRAMMAR));
  rec.SetWords(true);
  // the model is in memory now: free the copy of its files (the download stays in the cache)
  const wipe = (d) => { for (const n of vosk.FS.readdir(d)) if (n !== '.' && n !== '..') { const p = d + '/' + n; if (vosk.FS.isDir(vosk.FS.stat(p).mode)) wipe(p); else vosk.FS.unlink(p); } };
  wipe(at);
  postMessage({ ready: true });
}

// now: the sentence is still going on, so only "hey Jefke" itself counts
function check(json, now) {
  const w = JSON.parse(json).result || [], sure = (i, min) => !!w[i] && w[i].conf >= min;
  for (let i = 0; i + 1 < w.length; i++) {
    if (w[i].word !== 'jef' || w[i + 1].word !== 'ke') continue;
    const hey = i > 0 && /^h[eé]y?$/.test(w[i - 1].word) && sure(i - 1, SURE) && sure(i, SURE) && sure(i + 1, SURE);
    // "hey" is short and often lost in a room: then the name must be clear and be all that was said
    const alone = !now && i < 2 && w.length === i + 2 && sure(i, 0.9) && sure(i + 1, 0.9);
    const score = Math.min(w[i].conf, w[i + 1].conf); top = Math.max(top, score);
    if (hey || alone) { postMessage({ wake: true, score }); return true; }
  }
}
// Not waiting for the end of the sentence: he reacts at once, also in the middle of "hey Jefke, zet de muziek zachter".
let near = 0, top = 0;
function early() {
  if (!/(^| )h[eé]y? jef ke( |$)/.test(JSON.parse(rec.PartialResult()).partial || '')) { near = 0; return; }
  if (++near === 3) check(rec.FinalResult(), true);
}
let gain = 1;   // quiet speech from across the room is made louder
function louder(x) { let top = 0.02; for (const v of x) top = Math.max(top, Math.abs(v)); gain = Math.min(gain, 0.5 / top); }
function feed(x) {
  louder(x);
  if (x.length > room) { if (buf) vosk._free(buf); room = x.length; buf = vosk._malloc(room * 4); }
  const y = vosk.HEAPF32.subarray(buf >> 2, (buf >> 2) + x.length);
  for (let i = 0; i < x.length; i++) y[i] = Math.max(-1, Math.min(1, x[i] * gain)) * 32768;
  if (rec.AcceptWaveform(buf, x.length)) { near = 0; check(rec.Result()); } else early();
}

// Silence costs nothing: only sound that stands out from the background goes to the recogniser.
let floor = 0.001, pre = [], open = false, quiet = 0, late = 0, skipping = false;
// rtf: time spent per second of sound that went to the recogniser. Above 1 this phone cannot keep up.
let spent = 0, heard = 0, level = 0, told = 0;
onmessage = ({ data }) => {
  if (data.port) { data.port.onmessage = onmessage; return; }
  const open0 = open, t = performance.now(); hear(data);
  if (!data.audio) return;
  if (open0) { spent += performance.now() - t; heard += data.audio.length / 16; }
  for (let i = 0; i < data.audio.length; i += 8) level = Math.max(level, Math.abs(data.audio[i]));
  if (performance.now() - told < 500) return;
  told = performance.now(); postMessage({ stat: { rtf: heard ? spent / heard : 0, top, level, lag: Math.max(0, Date.now() - data.at) } }); top = level = 0;
  if (heard > 10000) { spent /= 2; heard /= 2; }
};
function hear(data) {
  if (!rec) return;
  if (data.fresh) { rec.FinalResult(); open = skipping = false; pre = []; quiet = near = 0; return; }
  const lag = Date.now() - data.at;
  if (skipping) { if (lag > 400) return; skipping = false; }
  if (lag > 6000) { skipping = true; open = false; pre = []; rec.FinalResult(); if (++late >= 3) postMessage({ slow: true }); return; }
  let loud = false;
  for (let i = 0; i + FRAME <= data.audio.length; i += FRAME) {
    let s = 0; for (let j = i; j < i + FRAME; j++) s += data.audio[j] * data.audio[j];
    const v = Math.sqrt(s / FRAME);
    floor = v < floor ? floor * 0.9 + v * 0.1 : Math.min(0.03, floor * 1.002 + 1e-7);
    if (v > Math.max(0.0015, floor * 2.2)) loud = true;
  }
  if (loud) quiet = 0; else quiet += data.audio.length / RATE;
  if (!open) {
    pre.push(data.audio);
    if (!loud) { while (pre.length > 8) pre.shift(); return; }
    open = true; gain = 12; for (const x of pre) louder(x); for (const x of pre) feed(x); pre = [];
    return;
  }
  feed(data.audio);
  if (quiet > 0.6) { open = false; near = 0; check(rec.FinalResult()); late = Math.max(0, late - 0.2); }
}
load().catch((e) => postMessage({ error: String((e && e.message) || e) }));
