'use strict';
// Unlocks the PC with your face. The recognising happens here on the phone; samples and pairing code stay in this browser.
// The PC is reached over the internet (net.js); the lamp's Bluetooth and USB are the fallback. Neither ever carries a bare "unlock":
// the PC sends a one-time number and only believes the answer (HMAC) of the phone that knows the pairing code.
window.JefUnlock = (() => {
  const STORE = 'jef-gezicht', SAMPLES = 6, MATCH = 0.45, TURN = 0.10;   // MATCH: lower = stricter (face-api's own default is 0.6)
  const $ = (id) => document.getElementById(id), sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  let saved = null; try { saved = JSON.parse(localStorage.getItem(STORE)); } catch (_) {}
  if (!saved || !saved.code || !Array.isArray(saved.faces) || saved.faces.length < 2) saved = null;
  const keep = () => { if (saved) localStorage.setItem(STORE, JSON.stringify(saved)); else localStorage.removeItem(STORE); };

  // ---------- secret ----------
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
  // ---------- the PC: internet first, then the lamp ----------
  // 'open' | 'slot' | 'onbekend' | 'geen' (not paired) | 'wacht' | null (no answer)
  async function state() {
    const n = await JefNet.ask(); if (n) return n.state;
    if (!JefBody.connected) return JefNet.code ? null : 'geen';
    const a = await request('F?', 6000);
    return isNonce(a) ? 'slot' : a;
  }
  // Is this really you? For spoken requests that can open the PC or run a command there.
  async function verify(no = 'ik open je pc niet') {
    if (!opt) return { ok: false, text: `Zonder camera zie ik niet wie je bent, dus ${no}.` };
    if (!mine()) return { ok: false, text: 'Daarvoor moet ik je gezicht kennen. Tik eerst op Gezicht ontgrendelen.' };
    if (busy) return { ok: false, text: 'Ik ben al naar je gezicht aan het kijken.' };
    try {
      const r = await guarded(() => recognise((t) => opt.tell(t, ['nieuwsgierig'])));
      next = performance.now() + 10000;
      return r === 'ok' && !stopped ? { ok: true } : { ok: false, text: stopped ? 'Oké, gestopt.' : `${MISS[r]} Dus ${no}.` };
    } catch (e) { console.warn('gezicht:', e.message); return { ok: false, text: 'Je gezicht herkennen lukte niet, dus ' + no + '.' }; }
  }
  const RESULT = { weg: 'Dat staat uit op je pc.', ok: 'Hoi, je pc is open.', open: 'Je pc is niet vergrendeld.', geen: 'Je pc is nog niet gekoppeld. Voer daar jef-nfc koppel uit.', wacht: 'Je pc laat even niemand toe. Wacht een minuut.', fout: 'Je pc weigert. Klopt de koppelcode nog?', onbekend: 'Je pc weet niet of het scherm op slot is.' };
  const NONE = { login: 'Je bent uitgelogd. Log eerst in op je brain.', weg: 'Geen internet op de gsm.' };
  const none = () => NONE[JefNet.state] || 'Ik bereik je pc niet. Staat hij aan en heeft hij internet?';
  // want: 'open' | 'slot' | 'wissel'
  async function act(want) {
    const code = JefNet.code; if (!code) return { ok: false, text: RESULT.geen };
    const n = await JefNet.act(want);
    if (n) {
      const ok = n.result === 'ok';
      if (ok && n.did === 'slot') sulk = true;   // you locked it on purpose: no opening by itself until you have been away
      return { ok, did: n.did, text: ok ? (n.did === 'slot' ? 'Je pc is op slot.' : n.already ? RESULT.open : RESULT.ok) : n.result === 'fout' ? (n.did === 'slot' ? 'Vergrendelen lukte niet op je pc.' : 'Je pc ging niet open. Gebruik je wachtwoord.') : RESULT[n.result] || none() };
    }
    if (want === 'slot' || !JefBody.connected) return { ok: false, text: none() };
    let v = await request('F?', 6000);   // the lamp can only open
    if (v === null) { await sleep(1600); v = await request('F?', 6000); }
    if (isNonce(v)) v = await request('FM ' + await mac(code, v), 9000);
    if (v === 'open' && want === 'wissel') return { ok: false, text: 'Zonder internet kan ik je pc alleen openen, niet op slot zetten.' };
    return { ok: v === 'ok' || v === 'open', did: 'open', text: RESULT[v] || none() };
  }
  const MISS = { onbekend: 'Ik herken je niet.', weg: 'Ik zie geen gezicht.', stil: 'Ik zag je hoofd niet bewegen.' };

  // ---------- by itself: only when the PC can be reached, someone is there and the PC says it is locked ----------
  // A face counts only with the code it was taught under: a new pairing must not let in a face someone taught in between.
  const mine = () => !!saved && saved.code === JefNet.code;
  let next = 0, sulk = false, gone = 0, misses = 0;
  async function watch() {
    const now = performance.now();
    if (opt.seen()) gone = 0; else gone = gone || now;
    if (gone && now - gone > 3000) sulk = false;   // you walked away: next time he asks again
    if (!mine() || !saved.on || busy || sulk || gone || now < next || !(JefNet.online || JefBody.connected) || !opt.free()) return;
    next = Infinity;
    let pause = 6000;
    try {
      const a = await state();
      if (a === 'geen' || a === 'wacht') pause = 60000;
      else if (a === 'slot' && !busy && opt.free()) await guarded(async () => {
        const r = await recognise((t) => opt.tell(t, ['nieuwsgierig']));
        if (r === 'onbekend' || r === 'weg') pause = Math.min(60000, 6000 * 2 ** ++misses); else misses = 0;   // looking is heavy: not over and over at someone he does not know
        if (r === 'stil' && !stopped) { sulk = true; opt.tell(MISS.stil, ['verward']); }
        if (r !== 'ok') return;
        const v = await act('open'); pause = 10000;
        if (!v.ok) sulk = true;
        if (!stopped) opt.tell(v.text, [v.ok ? 'heelblij' : 'verward']);
      });
    } catch (e) { pause = 60000; console.warn('gezicht:', e.message); }
    next = performance.now() + pause;
  }

  // ---------- panel ----------
  const note = (t) => { $('gmsg').textContent = t; };
  function show() {
    opt.button.classList.toggle('on', !!(saved && saved.on));
    $('gcodebox').hidden = !!saved; $('gcode').hidden = !!JefNet.code && JefNet.online; for (const id of ['gtest', 'gaan', 'gweg']) $(id).hidden = !saved;
    if (saved) $('gaan').textContent = saved.on ? 'Zet uit' : 'Zet aan';
  }
  // Teaching a face needs an open PC or the code again: whoever picks up the phone cannot add himself.
  async function enrol() {
    let code = JefNet.clean($('gcode').value);
    if (!code && !$('gcode').value.trim() && JefNet.code) {
      note('Even kijken of je pc open is…');
      if (await state() !== 'open') return note('Ontgrendel eerst je pc, of tik de koppelcode opnieuw in.');
      code = JefNet.code;
    }
    if (!code) return note('Die code klopt niet. Ze heeft 16 tekens, in groepjes van vier.');
    if (code !== JefNet.code) { if (JefNet.code) JefNfc.wipe(); JefNet.setCode(code); }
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
    if (!mine()) return note('Je pc is opnieuw gekoppeld. Tik op Vergeet mijn gezicht en leer het opnieuw.');
    $('gtest').disabled = true;
    try {
      await guarded(async () => {
        note('Even kijken…');
        const t0 = performance.now(), r = await recognise(note), info = lastScore === null ? '' : ` (afstand ${lastScore.toFixed(2)}, moet onder ${MATCH}; ${((performance.now() - t0) / 1000).toFixed(0)} s)`;
        if (stopped) return;
        if (r !== 'ok') return note(MISS[r] + info);
        note('Ik herken je. ' + (await act('open')).text + info);
      });
    } catch (e) { note('Dat ging mis: ' + e.message); }
    $('gtest').disabled = false;
  }
  // free(): nothing else going on; seen(): a face in view; tell(text, moods): say it; hold(on): keep the lamp still
  function create(o) {
    opt = o; video = o.video;
    opt.button.onclick = () => { $('gpaneel').hidden = false; note(saved ? (saved.on ? 'Staat aan.' : 'Staat uit.') : JefNet.code ? 'Je pc is al gekoppeld. Laat hem open staan en tik op Leer mijn gezicht.' : 'Voer op je pc jef-nfc koppel uit en tik de code hier in.'); show(); };
    $('gdicht').onclick = () => { stopped = true; $('gpaneel').hidden = true; };
    $('gleer').onclick = enrol; $('gtest').onclick = test;
    $('gaan').onclick = () => { saved.on = !saved.on; if (!saved.on) stopped = true; keep(); next = 0; sulk = false; note(saved.on ? 'Staat aan.' : 'Staat uit.'); show(); };
    $('gweg').onclick = () => { stopped = true; saved = null; keep(); lastScore = null; note('Vergeten: je gezicht is gewist op deze gsm.'); show(); };
    opt.button.hidden = false; show(); setInterval(watch, 1000);
    if (saved && saved.on) setTimeout(() => load().catch(() => {}), 5000);   // ready before you need it
  }
  const forget = () => { stopped = true; saved = null; keep(); if (opt) show(); };
  return { create, event, mac, state, act, forget, verify, cancel() { stopped = true; }, unreachable: none, get busy() { return busy; } };
})();
