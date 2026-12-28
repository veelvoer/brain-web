'use strict';
// Unlocks the PC with your face. The recognising happens here on the phone; samples and pairing code stay in this browser.
// The lamp has no secure Bluetooth, so the PC never gets a bare "unlock": it sends a one-time number and
// only believes the answer (HMAC) of the phone that knows the pairing code.
window.JefUnlock = (() => {
  const STORE = 'jef-gezicht', SAMPLES = 6, MATCH = 0.45, TURN = 0.10;   // MATCH: lower = stricter (face-api's own default is 0.6)
  const $ = (id) => document.getElementById(id), sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  let saved = null; try { saved = JSON.parse(localStorage.getItem(STORE)); } catch (_) {}
  if (!saved || !saved.code || !Array.isArray(saved.faces) || saved.faces.length < 2) saved = null;
  const keep = () => { if (saved) localStorage.setItem(STORE, JSON.stringify(saved)); else localStorage.removeItem(STORE); };

  // ---------- secret ----------
  const cleanCode = (t) => { const c = t.toUpperCase().replace(/[^0-9A-Z]/g, '').replace(/O/g, '0').replace(/[IL]/g, '1'); return /^[0-9A-HJKMNP-TV-Z]{16}$/.test(c) ? c : null; };
  async function mac(code, nonce) {
    const b = (t) => new TextEncoder().encode(t);
    const key = await crypto.subtle.importKey('raw', await crypto.subtle.digest('SHA-256', b('jef-gezicht-sleutel:' + code)), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
    return [...new Uint8Array(await crypto.subtle.sign('HMAC', key, b('jef-gezicht:' + nonce))).slice(0, 8)].map((v) => v.toString(16).padStart(2, '0')).join('');
  }

  // ---------- messages through the lamp ----------
  let waiting = null, turn = Promise.resolve();
  function event(line) {
    if (!line.startsWith('FN ')) return false;
    if (waiting) waiting(line.slice(3));
    return true;
  }
  const send1 = (line, ms) => new Promise((done) => {
    const finish = (v) => { if (waiting !== finish) return; clearTimeout(timer); waiting = null; done(v); }, timer = setTimeout(() => finish(null), ms);
    waiting = finish;
    JefBody.send(line).catch(() => finish(null));
  });
  const request = (line, ms) => (turn = turn.then(() => send1(line, ms)));   // one question at a time
  const isNonce = (v) => /^[0-9a-f]{16}$/.test(v || '');

  // ---------- recognising (loaded only when you use it: 8 MB) ----------
  let ready = null;
  function load() {
    if (!ready) ready = (async () => {
      if (!window.faceapi) await new Promise((ok, no) => { const s = document.createElement('script'); s.src = 'gezicht/face-api.js?v=1'; s.onload = ok; s.onerror = () => no(new Error('laden mislukt')); document.head.append(s); });
      const { tf, nets } = faceapi;
      if (!(await tf.setBackend('webgl').catch(() => false))) await tf.setBackend('cpu');
      await tf.ready();
      for (const n of [nets.tinyFaceDetector, nets.faceLandmark68Net, nets.faceRecognitionNet]) await n.loadFromUri('gezicht');
    })().catch((e) => { ready = null; throw e; });
    return ready;
  }
  const cv = document.createElement('canvas');
  let video = null;
  // One look at the camera; full = also who it is (slow part).
  async function look(full) {
    const w = Math.min(640, video.videoWidth), h = Math.round(w * video.videoHeight / video.videoWidth);
    if (!w) return null;
    cv.width = w; cv.height = h; cv.getContext('2d').drawImage(video, 0, 0, w, h);
    const found = faceapi.detectSingleFace(cv, new faceapi.TinyFaceDetectorOptions({ inputSize: 224, scoreThreshold: 0.5 })).withFaceLandmarks();
    const r = await (full ? found.withFaceDescriptor() : found);
    return r ? { who: r.descriptor, pose: pose(r.landmarks.positions) } : null;
  }
  // Nose tip measured along the eye line and the eyes-mouth line. A flat photo keeps these numbers however you tilt it;
  // a real nose sticks out, so they change when the head turns or nods.
  function pose(p) {
    const ex = (p[36].x + p[45].x) / 2, ey = (p[36].y + p[45].y) / 2, ux = p[45].x - p[36].x, uy = p[45].y - p[36].y;
    const vx = (p[48].x + p[54].x) / 2 - ex, vy = (p[48].y + p[54].y) / 2 - ey, nx = p[30].x - ex, ny = p[30].y - ey, d = ux * vy - uy * vx;
    return [(nx * vy - ny * vx) / d, (ux * ny - uy * nx) / d];
  }
  const dist = (a, b) => Math.sqrt(a.reduce((s, v, i) => s + (v - b[i]) ** 2, 0));
  // Average of the two nearest samples: one unlucky sample cannot let someone in.
  const score = (who, faces) => { const d = faces.map((f) => dist(f, who)).sort((a, b) => a - b); return (d[0] + d[1]) / 2; };

  let busy = false, stopped = false, opt = null, lastScore = null;
  // 'ok' | 'onbekend' | 'stil' (no movement seen) | 'weg'
  async function recognise(tell) {
    await load(); lastScore = null;
    const known = async (ms) => {
      const end = performance.now() + ms; let seen = false;
      while (saved && !stopped) {
        const r = await look(true);
        if (r) { seen = true; lastScore = score([...r.who], saved.faces); if (lastScore < MATCH) return r; }
        if (performance.now() > end) break;
        await sleep(30);
      }
      return seen ? 'onbekend' : 'weg';
    };
    const first = await known(5000);
    if (typeof first === 'string') return first;
    tell('Draai je hoofd rustig even opzij, of knik.');
    const end = performance.now() + 15000, hits = {};
    let moved = false;
    while (!moved && !stopped && performance.now() < end) {
      const r = await look(false);
      if (r) for (const i of [0, 1]) { const d = r.pose[i] - first.pose[i]; if (Math.abs(d) > TURN) { const k = i + (d > 0 ? '+' : '-'); hits[k] = (hits[k] || 0) + 1; if (hits[k] >= 2) moved = true; } }
      await sleep(30);
    }
    if (!moved) return 'stil';
    const last = await known(8000);   // still the same person?
    return typeof last === 'string' ? last : 'ok';
  }
  async function guarded(work) {
    if (busy) return; busy = true; stopped = false; opt.hold(true);
    try { return await work(); } finally { busy = false; opt.hold(false); }
  }
  // Asks a fresh number and answers it. Returns the PC's verdict.
  async function unlock() {
    let n = await request('F?', 6000);
    if (n === null) { await sleep(1600); n = await request('F?', 6000); }
    if (!isNonce(n)) return n;
    if (!saved || stopped) return 'fout';
    return request('FM ' + await mac(saved.code, n), 9000);
  }
  const RESULT = { ok: 'Hoi, je pc is open.', open: 'Je pc is niet vergrendeld.', geen: 'Je pc is nog niet gekoppeld. Voer daar jef-nfc koppel-gezicht uit.', wacht: 'Je pc laat even niemand toe. Wacht een minuut.', fout: 'Je pc weigert. Klopt de koppelcode nog?' };
  const verdict = (v) => RESULT[v] || 'Je pc antwoordt niet. Staat hij aan, en zit de lamp er met usb aan?';
  const MISS = { onbekend: 'Ik herken je niet.', weg: 'Ik zie geen gezicht.', stil: 'Ik zag je hoofd niet bewegen.' };

  // ---------- by itself: only when the lamp is connected, someone is there and the PC says it is locked ----------
  let next = 0, sulk = false, gone = 0;
  async function watch() {
    const now = performance.now();
    if (opt.seen()) gone = 0; else gone = gone || now;
    if (gone && now - gone > 3000) sulk = false;   // you walked away: next time he asks again
    if (!saved || !saved.on || busy || sulk || gone || now < next || !JefBody.connected || !opt.free()) return;
    next = Infinity;
    let pause = 6000;
    try {
      const a = await request('F?', 6000);
      if (a === null) pause = 30000; else if (a === 'geen' || a === 'wacht') pause = 60000;
      else if (isNonce(a) && !busy && opt.free()) await guarded(async () => {
        const r = await recognise((t) => opt.tell(t, ['nieuwsgierig']));
        if (r === 'stil' && !stopped) { sulk = true; opt.tell(MISS.stil, ['verward']); }
        if (r !== 'ok') return;
        const v = await unlock(); pause = 10000;
        if (v !== 'ok' && v !== 'open') sulk = true;
        if (!stopped) opt.tell(verdict(v), [v === 'ok' ? 'heelblij' : 'verward']);
      });
    } catch (e) { pause = 60000; console.warn('gezicht:', e.message); }
    next = performance.now() + pause;
  }

  // ---------- panel ----------
  const note = (t) => { $('gmsg').textContent = t; };
  function show() {
    opt.button.classList.toggle('on', !!(saved && saved.on));
    $('gcodebox').hidden = !!saved; for (const id of ['gtest', 'gaan', 'gweg']) $(id).hidden = !saved;
    if (saved) $('gaan').textContent = saved.on ? 'Zet uit' : 'Zet aan';
  }
  // Teaching a face always needs the code again: whoever picks up the phone cannot add himself.
  async function enrol() {
    const code = cleanCode($('gcode').value);
    if (!code) return note('Die code klopt niet. Ze heeft 16 tekens, in groepjes van vier.');
    $('gcode').blur(); $('gleer').disabled = true;
    try {
      await guarded(async () => {
        note('Even laden. De eerste keer duurt dat wat langer…'); await load();
        const faces = [], hint = ['Kijk recht naar mij', 'Blijf kijken', 'Kijk een beetje naar links', 'Kijk een beetje naar rechts', 'Kijk een beetje omhoog', 'Nog een keer recht'];
        const end = performance.now() + 180000;
        while (faces.length < SAMPLES) {
          if (stopped || performance.now() > end) return note(stopped ? 'Gestopt.' : 'Dat lukte niet. Zorg voor licht op je gezicht en probeer opnieuw.');
          note(`${hint[faces.length]} (${faces.length + 1} van ${SAMPLES})`); await sleep(900);
          const r = await look(true), who = r && [...r.who];
          if (who && who.every(Number.isFinite) && (!faces.length || dist(faces[0], who) < 0.5)) faces.push(who.map((v) => +v.toFixed(4)));
        }
        if (stopped) return note('Gestopt.');
        saved = { code, faces, on: true }; keep(); next = 0; sulk = false; $('gcode').value = '';
        note('Klaar, ik ken je nu. Vergrendel je pc om het te proberen.');
      });
    } catch (e) { note('Dat ging mis: ' + e.message); }
    $('gleer').disabled = false; show();
  }
  async function test() {
    $('gtest').disabled = true;
    try {
      await guarded(async () => {
        note('Even kijken…');
        const t0 = performance.now(), r = await recognise(note), info = lastScore === null ? '' : ` (afstand ${lastScore.toFixed(2)}, moet onder ${MATCH}; ${((performance.now() - t0) / 1000).toFixed(0)} s)`;
        if (stopped) return;
        if (r !== 'ok') return note(MISS[r] + info);
        if (!JefBody.connected) return note('Ik herken je. Verbind nu nog mijn lamp.' + info);
        note('Ik herken je. ' + verdict(await unlock()) + info);
      });
    } catch (e) { note('Dat ging mis: ' + e.message); }
    $('gtest').disabled = false;
  }
  // free(): nothing else going on; seen(): a face in view; tell(text, moods): say it; hold(on): keep the lamp still
  function create(o) {
    opt = o; video = o.video;
    opt.button.onclick = () => { $('gpaneel').hidden = false; note(saved ? (saved.on ? 'Staat aan.' : 'Staat uit.') : 'Voer op je pc jef-nfc koppel-gezicht uit en tik de code hier in.'); show(); };
    $('gdicht').onclick = () => { stopped = true; $('gpaneel').hidden = true; };
    $('gleer').onclick = enrol; $('gtest').onclick = test;
    $('gaan').onclick = () => { saved.on = !saved.on; if (!saved.on) stopped = true; keep(); next = 0; sulk = false; note(saved.on ? 'Staat aan.' : 'Staat uit.'); show(); };
    $('gweg').onclick = () => { stopped = true; saved = null; keep(); lastScore = null; note('Vergeten: gezicht en code zijn gewist op deze gsm.'); show(); };
    opt.button.hidden = false; show(); setInterval(watch, 1000);
    if (saved && saved.on) setTimeout(() => load().catch(() => {}), 5000);   // ready before you need it
  }
  // for the NFC cards (nfc.js): same questions to the PC, without the face
  const ask = () => request('F?', 6000);
  async function open(code) {
    let v = await ask();
    if (isNonce(v)) v = await request('FM ' + await mac(code, v), 9000);
    return { ok: v === 'ok' || v === 'open', text: verdict(v) };
  }
  return { create, event, mac, ask, open, get busy() { return busy; } };
})();
