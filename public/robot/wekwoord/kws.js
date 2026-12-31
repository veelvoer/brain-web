"use strict";
// A small network that knows one sound: "hey Jefke". No speech to text. Plain JavaScript, one step per 20 ms of sound (16 kHz).
// Trained by us on computer voices, weights in jefke.bin.
self.JefKws = (() => {
  const WIN = 512, HOP = 320, BINS = 257;
  // jefke.bin: length of the header, header (JSON), 16-bit weights
  function parse(ab) {
    const n = new DataView(ab).getUint32(0, true), h = JSON.parse(new TextDecoder().decode(new Uint8Array(ab, 4, n))), w = {}; let at = 4 + n;
    for (const [name, len, scale] of h.w) { const q = new Int16Array(ab.slice(at, at + len * 2)), f = w[name] = new Float32Array(len); for (let i = 0; i < len; i++) f[i] = q[i] * scale; at += len * 2; }
    return { h, w };
  }
  return function (ab) {
    const { h, w } = parse(ab), C = h.c, NM = h.mels, K = h.k;
    // ---- sound -> 40 bands, with automatic level per band (PCEN), so that near, far, soft and loud look alike
    const hann = Float32Array.from({ length: WIN }, (_, i) => 0.5 - 0.5 * Math.cos(2 * Math.PI * i / WIN));
    const cos = Float32Array.from({ length: WIN / 2 }, (_, i) => Math.cos(2 * Math.PI * i / WIN)), sin = Float32Array.from({ length: WIN / 2 }, (_, i) => -Math.sin(2 * Math.PI * i / WIN));
    const rev = Uint16Array.from({ length: WIN }, (_, i) => { let r = 0; for (let b = 0; b < 9; b++) r |= ((i >> b) & 1) << (8 - b); return r; });
    const mel = (f) => 2595 * Math.log10(1 + f / 700), hz = (m) => 700 * (10 ** (m / 2595) - 1), lo = mel(60), hi = mel(7600);
    const edge = Array.from({ length: NM + 2 }, (_, i) => hz(lo + (hi - lo) * i / (NM + 1)));
    const bank = Array.from({ length: NM }, (_, m) => { let from = -1; const v = []; for (let k = 0; k < BINS; k++) { const f = k * 16000 / WIN, x = Math.min((f - edge[m]) / (edge[m + 1] - edge[m]), (edge[m + 2] - f) / (edge[m + 2] - edge[m + 1])); if (x > 0) { if (from < 0) from = k; v.push(x); } } return { from, v: Float32Array.from(v) }; });
    const re = new Float32Array(WIN), im = new Float32Array(WIN), pow = new Float32Array(BINS), M = new Float32Array(NM), feat = new Float32Array(NM);
    const wave = new Float32Array(WIN); let have = 0, first = true;
    function bands() {
      for (let i = 0; i < WIN; i++) { re[rev[i]] = wave[i] * hann[i]; im[i] = 0; }
      for (let size = 2; size <= WIN; size <<= 1) {
        const half = size >> 1, step = WIN / size;
        for (let i = 0; i < WIN; i += size) for (let j = 0, k = 0; j < half; j++, k += step) {
          const a = i + j, b = a + half, xr = re[b] * cos[k] - im[b] * sin[k], xi = re[b] * sin[k] + im[b] * cos[k];
          re[b] = re[a] - xr; im[b] = im[a] - xi; re[a] += xr; im[a] += xi;
        }
      }
      for (let k = 0; k < BINS; k++) pow[k] = re[k] * re[k] + im[k] * im[k];
      const { s, al, de, eps } = h, off = Math.sqrt(de);
      for (let m = 0; m < NM; m++) {
        const { from, v } = bank[m]; let e = 0; for (let k = 0; k < v.length; k++) e += pow[from + k] * v[k];
        M[m] = first ? e : (1 - s) * M[m] + s * e;
        feat[m] = Math.sqrt(e / (eps + M[m]) ** al + de) - off;
      }
      first = false;
    }
    // ---- the network: causal convolutions, each remembers just the past it needs
    const KEEP = 32, LAGS = [0, 6, 12, 20], hid = new Float32Array(KEEP * C); let logit = 0;
    const inp = [new Float32Array(NM), new Float32Array(NM), new Float32Array(NM)]; let t = 0;
    const layers = h.dil.map((d, i) => ({ d, n: (K - 1) * d + 1, ring: new Float32Array(((K - 1) * d + 1) * C), dw: w['d' + i], db: w['db' + i], pw: w['p' + i], pb: w['pb' + i] }));
    const x = new Float32Array(C), y = new Float32Array(C), a = w.a, ab_ = w.ab, o = w.o, ob = w.ob;
    function net() {
      inp[t % 3].set(feat);
      const i0 = inp[(t + 1) % 3], i1 = inp[(t + 2) % 3], i2 = inp[t % 3];   // oldest first
      for (let c = 0, p = 0; c < C; c++, p += 3 * NM) { let s = ab_[c]; for (let m = 0; m < NM; m++) s += a[p + m] * i0[m] + a[p + NM + m] * i1[m] + a[p + 2 * NM + m] * i2[m]; x[c] = s > 0 ? s : 0; }
      for (const l of layers) {
        const { ring, n, d, dw, db, pw, pb } = l, now = t % n; ring.set(x, now * C); y.set(db);
        for (let k = 0; k < K; k++) { const r = ((now - (K - 1 - k) * d + n) % n) * C, q = k * C; for (let c = 0; c < C; c++) y[c] += dw[q + c] * ring[r + c]; }
        for (let c = 0; c < C; c++) x[c] += pb[c];
        for (let j = 0; j < C; j++) { const v = y[j]; if (v <= 0) continue; const q = j * C; for (let c = 0; c < C; c++) x[c] += pw[q + c] * v; }
      }
      const at = (t % KEEP) * C;
      let s = ob[0]; for (let c = 0; c < C; c++) { const v = x[c] > 0 ? x[c] : 0; hid[at + c] = v; s += o[c] * v; }
      t++; return logit = s;
    }
    const prob = (s) => 1 / (1 + Math.exp(-s));
    // What the network "thinks" now and a moment ago: the numbers that your own voice is learned from (leer.js).
    function emb(out, at) { LAGS.forEach((l, i) => { const q = ((t - 1 - l + 2 * KEEP) % KEEP) * C; for (let c = 0; c < C; c++) out[at + i * C + c] = hid[q + c]; }); }
    return {
      h, feat, dim: LAGS.length * C, bands: NM, emb, get logit() { return logit; },
      reset() { have = 0; first = true; t = 0; hid.fill(0); for (const l of layers) l.ring.fill(0); for (const v of inp) v.fill(0); },
      // each(score) is called for every 20 ms
      // sound -> only the bands, without the network
      bandsOf(s) { have = 0; first = true; const n = Math.max(0, Math.floor((s.length - WIN) / HOP) + 1), out = new Float32Array(n * NM); for (let i = 0; i < n; i++) { wave.set(s.subarray(i * HOP, i * HOP + WIN)); bands(); out.set(feat, i * NM); } first = true; return out; },
      // one step from stored bands
      stepBands(f, at) { feat.set(f.subarray(at, at + NM)); return net(); },
      feed(s, each) {
        for (let i = 0; i < s.length;) {
          const n = Math.min(WIN - have, s.length - i); wave.set(s.subarray(i, i + n), have); have += n; i += n;
          if (have === WIN) { bands(); each(prob(net())); wave.copyWithin(0, HOP); have = WIN - HOP; }
        }
      },
    };
  };
})();
