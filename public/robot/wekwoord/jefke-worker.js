'use strict';
// Hears "hey Jefke" on the phone itself, by its sound (kws.js). No speech to text; no sound ever leaves this worker.
// In:  { port } from the microphone (ear-tap.js) or { audio: Float32Array 16 kHz mono, at } | { fresh, strict } (the microphone was just opened; strict: his own voice is in the room)
// Out: { ready } | { wake, score } | { stat: { rtf, top, level, lag } } (twice a second, numbers only) | { error }
importScripts('kws.js?v=1');
// One clear peak is enough. Somebody who was just not understood says it again: the second time within 5 s less is enough.
const SURE = 0.98, AGAIN = 0.9, NEAR = 0.7, STRICT = 0.99;
let kws = null, strict = false, rest = 0, skip = 0, n = 0, near = -1e9;   // n: steps of 20 ms
let spent = 0, heard = 0, top = 0, level = 0;
function step(p) {
  n++; if (skip > 0) { skip--; return; }   // the first moment of an open microphone
  if (p > top) top = p;
  if (rest > 0) { rest--; return; }
  const ago = n - near;
  if (p >= (strict ? STRICT : SURE) || (!strict && p >= AGAIN && ago >= 35 && ago <= 250)) { rest = 75; near = -1e9; postMessage({ wake: true, score: p }); return; }
  if (p >= NEAR && ago > 35) near = n;
}
function sound({ audio: a, at }) {
  if (!kws) return;
  const t = performance.now(); kws.feed(a, step); spent += performance.now() - t; heard += a.length / 16;
  for (let i = 0; i < a.length; i += 8) level = Math.max(level, Math.abs(a[i]));
  if (heard >= 500) { postMessage({ stat: { rtf: spent / heard, top, level, lag: Math.max(0, Date.now() - at) } }); spent = heard = top = level = 0; }
}
onmessage = ({ data }) => {
  if (data.fresh) { if (kws) kws.reset(); strict = !!data.strict; rest = 0; skip = 10; }   // near stays: the microphone may close between two tries
  if (data.port) data.port.onmessage = (e) => sound(e.data);
  if (data.audio) sound(data);
};
fetch('jefke.bin?v=1').then((r) => { if (!r.ok) throw new Error('model ' + r.status); return r.arrayBuffer(); })
  .then((b) => { kws = self.JefKws(b); postMessage({ ready: true }); })
  .catch((e) => postMessage({ error: String((e && e.message) || e) }));
