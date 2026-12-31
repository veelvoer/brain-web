"use strict";
// "Leer mijn stem": learns how one person says "hey Jefke", on the phone itself. Runs inside jefke-worker.js.
// The network (kws.js) stays as it is; on top of its own score comes a small correction, learned from a few takes of you
// against your normal talk and against ordinary speech of others (basis.bin: only numbers of the network, no sound).
self.JefLeer = (() => {
  const RATE = 50, L2 = 0.02, FULL = 120, QUICK = 80, FOLDS = 4, SPAN = 25;   // steps per second; SPAN: around the end of the word, where the best moment is looked for
  const dot = (w, X, at, n) => { let s = 0; for (let i = 0; i < n; i++) s += w[i] * X[at + i]; return s; };
  // basis.bin: length of the header, header { n, speech (rows from ordinary speech come first, then words that look like it), hours, dim }, mean, 1/spread, score of the network, rows in 8 bits (0.05 per step)
  function basis(ab) {
    const n = new DataView(ab).getUint32(0, true), h = JSON.parse(new TextDecoder().decode(new Uint8Array(ab, 4, n))); let at = 4 + n;
    const f = (len) => { const a = new Float32Array(ab.slice(at, at + len * 4)); at += len * 4; return a; };
    const mean = f(h.dim), inv = f(h.dim), g = f(h.n), q = new Int8Array(ab, at, h.n * h.dim), Z = new Float32Array(q.length); for (let i = 0; i < q.length; i++) Z[i] = q[i] * 0.05;
    return { ...h, mean, inv, g, Z };
  }
  // stored bands -> per step the score of the network and the numbers behind it
  function look(k, bands) {
    const n = bands.length / k.bands, X = new Float32Array(n * k.dim), g = new Float32Array(n); k.reset();
    for (let i = 0; i < n; i++) { g[i] = k.stepBands(bands, i * k.bands); k.emb(X, i * k.dim); }
    k.reset(); return { n, X, g };
  }
  const norm = (b, X) => { for (let i = 0; i < X.length; i++) { const d = i % b.dim; X[i] = Math.max(-6.35, Math.min(6.35, (X[i] - b.mean[d]) * b.inv[d])); } return X; };
  // rows: [{ X, at, g, y, c }]  ->  weights that move the score: g + w.x + b
  function fit(rows, dim, STEPS) {
    const w = new Float64Array(dim), m = new Float64Array(dim), v = new Float64Array(dim), gr = new Float64Array(dim); let b = 0, mb = 0, vb = 0;
    let P = 0, N = 0; for (const r of rows) if (r.y) P += r.c; else N += r.c;
    for (let s = 1; s <= STEPS; s++) {
      for (let i = 0; i < dim; i++) gr[i] = L2 * w[i]; let gb = 0;
      for (const r of rows) {
        const e = (1 / (1 + Math.exp(-(r.g + b + dot(w, r.X, r.at, dim)))) - r.y) * r.c / (r.y ? P : N); if (Math.abs(e) < 1e-7) continue;
        gb += e; const X = r.X, at = r.at; for (let i = 0; i < dim; i++) gr[i] += e * X[at + i];
      }
      const lr = 0.03 * (1 - s / (STEPS + 1)) + 0.002, c1 = 1 - 0.9 ** s, c2 = 1 - 0.99 ** s;
      for (let i = 0; i < dim; i++) { m[i] = 0.9 * m[i] + 0.1 * gr[i]; v[i] = 0.99 * v[i] + 0.01 * gr[i] * gr[i]; w[i] -= lr * (m[i] / c1) / (Math.sqrt(v[i] / c2) + 1e-6); }
      mb = 0.9 * mb + 0.1 * gb; vb = 0.99 * vb + 0.01 * gb * gb; b -= lr * (mb / c1) / (Math.sqrt(vb / c2) + 1e-6);
    }
    return { w, b };
  }
  // takes: [{ bands: [Float32Array, ...same take with other speed or noise], end: [step where the word ends, ...] }], talk: bands of normal talk
  function train(k, bs, takes, talk) {
    const D = bs.dim, S = (m, r) => r.g + m.b + dot(m.w, r.X, r.at, D);
    const T = takes.map((t) => t.bands.map((b, i) => { const o = look(k, b); norm(bs, o.X); o.from = Math.max(8, t.end[i] - 8); o.to = Math.min(o.n - 1, t.end[i] + SPAN); return o; }));
    const row = (o, i, y, c) => ({ X: o.X, at: i * D, g: o.g[i], y, c });
    const best = (o, m) => { let j = o.from, top = -1e9; for (let i = o.from; i <= o.to; i++) { const s = m ? S(m, row(o, i)) : o.g[i]; if (s > top) { top = s; j = i; } } return [j, top]; };
    const neg = []; for (let i = 0; i < bs.n; i++) neg.push({ X: bs.Z, at: i * D, g: bs.g[i], y: 0, c: 1 });
    const own = []; if (talk) { const o = look(k, talk); norm(bs, o.X); for (let i = 15; i < o.n; i += 2) own.push(row(o, i, 0, 1)); }
    // your own talk counts for a quarter of all "not this" examples
    const c = own.length ? bs.n / 3 / own.length : 0; for (const r of own) r.c = c;
    const learn = (idx, negs, quick) => {
      let m = null;
      for (let round = quick ? 1 : 0; round < 2; round++) {
        const rows = negs.slice();
        for (const i of idx) for (const o of T[i]) { const [j] = best(o, m); for (const d of [-1, 0, 1]) if (j + d >= 0 && j + d < o.n) rows.push(row(o, j + d, 1, d ? 0.5 : 1)); for (let q = 8; q < o.from - 14; q += 4) rows.push(row(o, q, 0, 0.5)); }
        m = fit(rows, D, quick ? QUICK : FULL);
      }
      return m;
    };
    // How well does it work on takes it did not learn from? That sets the limit, not the takes it already knows.
    const pos = [], bg = [], talkTop = [];
    for (let f = 0; f < FOLDS; f++) {
      const m = learn([...T.keys()].filter((i) => i % FOLDS !== f), [...neg, ...own].filter((_, i) => i % FOLDS !== f), true);
      for (let i = f; i < T.length; i += FOLDS) pos.push(best(T[i][0], m)[1]);
      for (let i = f; i < bs.speech; i += FOLDS) bg.push(S(m, neg[i]));
      let top = -99; for (let i = 0; i < own.length; i++) if ((bs.n + i) % FOLDS === f) top = Math.max(top, S(m, own[i])); talkTop.push(top);
    }
    pos.sort((a, b) => a - b); bg.sort((a, b) => b - a);
    const fa = (perHour) => bg[Math.min(bg.length - 1, Math.round(perHour * bs.hours))];
    const low = pos[Math.floor(pos.length * 0.1)] - 0.5, strict = fa(1), loose = fa(4);   // false alarms per hour of ordinary speech close by
    const limit = Math.max(loose, Math.min(strict, low));
    const m = learn([...T.keys()], [...neg, ...own], false);
    return { w: Float32Array.from(m.w, (x, i) => x * bs.inv[i]), b: m.b - bs.mean.reduce((s, x, i) => s + x * bs.inv[i] * m.w[i], 0), limit, strict: Math.max(limit, strict) + 1.5, heard: pos.filter((p) => p >= limit).length, of: pos.length, pos, talk: Math.max(...talkTop) };
  }
  // the score of one step while listening
  function scorer(k, p) { const x = new Float32Array(k.dim); return () => { k.emb(x, 0); return k.logit + p.b + dot(p.w, x, 0, k.dim); }; }
  // The same take a bit faster, slower and with noise, so that few takes are enough.
  function variants(a, end) {
    const at = (v, r) => { const o = new Float32Array(Math.floor(v.length / r) - 1); for (let i = 0; i < o.length; i++) { const x = i * r, j = x | 0; o[i] = v[j] + (v[j + 1] - v[j]) * (x - j); } return o; };
    let e = 0; for (const x of a) e += x * x; e = Math.sqrt(e / a.length); let z = 0; const noise = Float32Array.from(a, (x) => { z = 0.9 * z + (Math.random() - 0.5); return x + z * e * 0.25; });
    return { audio: [a, at(a, 0.93), at(a, 1.07), noise], end: [end, end / 0.93, end / 1.07, end].map((s) => Math.round((s - 512) / 320)) };
  }
  return { RATE, basis, look, train, scorer, variants, norm };
})();
