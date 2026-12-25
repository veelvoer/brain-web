'use strict';
const $ = (id) => document.getElementById(id);
const cv = $('c'), g = cv.getContext('2d');
let state = 'idle';                 // idle | listen | think | talk
let running = false, paused = false, face = null, faceAt = 0, rec = null;
const history = [];
const say = (t) => { $('txt').textContent = t; };
let mood = null, moodUntil = 0, idleNext = 4, analyser = null, levels = null, shown = 'idle';
const face_ = JefFace.create(cv, {
  tick(f, t) {
    // where to look: at you when the camera sees you
    f.look = face && performance.now() - faceAt < 800 ? { lx: face.x * 1.6, ly: face.y * 1.4 } : null;
    // mouth follows the loudness of the voice
    let level = 0;
    if (state === 'talk') {
      if (playing && analyser) { analyser.getByteTimeDomainData(levels); let sum = 0; for (const v of levels) sum += (v - 128) * (v - 128); level = Math.min(1, Math.sqrt(sum / levels.length) / 28); }
      else level = Math.abs(Math.sin(t * 11)) * 0.6;
    }
    f.talk += (level - f.talk) * 0.5;
    if (state !== shown) {
      shown = state;
      if (state === 'listen') JefBody.play(['luistert']); else if (state === 'think') JefBody.play(['denken']);
      if (state === 'listen') f.set('luistert'); else if (state === 'think') f.set('denken', 'nieuwsgierig'); else if (state === 'talk' && mood) { const faces = mood.filter((m) => !JefBody.names.includes(m)); f.set(faces[0] || 'blij', faces[1]); JefBody.play(mood); }
      if (state === 'idle') { moodUntil = t + 3; idleNext = t + 6; }
    }
    // little moods of its own while nothing happens
    if (state === 'idle' && t > moodUntil && t > idleNext) {
      const calm = ['neutraal', 'blij', 'nieuwsgierig', 'denken', 'knipoog', 'saai', 'verlegen', 'trots', 'ondeugend', 'cool', 'schattig', 'opgelucht'];
      const m = paused ? 'slaperig' : calm[Math.floor(Math.random() * calm.length)]; f.set(m); JefBody.play([m]); idleNext = t + 4 + Math.random() * 6;
    }
  },
});

// ---------- body: the lamp moves along, when connected ----------
setInterval(() => JefBody.step(face && performance.now() - faceAt < 800 ? face : null), 120);
if (navigator.bluetooth) {
  $('lamp').hidden = false;
  $('lamp').onclick = () => JefBody.connect().then(() => { $('lamp').textContent = 'Lamp verbonden'; }, () => { $('lamp').textContent = 'Niet gelukt, probeer opnieuw'; });
}

// ---------- eyes follow your face (runs on the phone, no picture leaves it) ----------
async function follow() {
  const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'user', width: 320, height: 240 }, audio: false });
  const video = document.createElement('video'); video.muted = true; video.playsInline = true; video.srcObject = stream; await video.play();
  const bytes = new Int8Array(await (await fetch('facefinder')).arrayBuffer());
  const classify = pico.unpack_cascade(bytes);
  const c = document.createElement('canvas'), x = c.getContext('2d', { willReadFrequently: true });
  const memory = pico.instantiate_detection_memory(5);   // adds up the last frames: steadier, fewer misses
  const tick = () => {
    const W = 240, H = Math.round(240 * (video.videoHeight || 3) / (video.videoWidth || 4));
    c.width = W; c.height = H; x.drawImage(video, 0, 0, W, H);
    const rgba = x.getImageData(0, 0, W, H).data, gray = new Uint8Array(W * H);
    for (let i = 0; i < W * H; i++) gray[i] = (2 * rgba[4 * i] + 7 * rgba[4 * i + 1] + rgba[4 * i + 2]) / 10;
    let dets = pico.run_cascade({ pixels: gray, nrows: H, ncols: W, ldim: W }, classify, { shiftfactor: 0.1, minsize: 40, maxsize: 400, scalefactor: 1.1 });
    dets = pico.cluster_detections(memory(dets), 0.2).filter((q) => q[3] > 40).sort((a, b) => b[2] - a[2]);
    // the camera image is not mirrored, so flip x: the eyes move towards where you are
    if (dets.length) { const [r, col] = dets[0]; face = { x: -(col / W - 0.5) * 2, y: (r / H - 0.5) * 2 }; faceAt = performance.now(); }
    setTimeout(tick, 120);
  };
  tick();
}

// ---------- talking ----------
const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
function listen() {
  if (!SR || !running || paused || state !== 'idle') return;
  rec = new SR(); rec.lang = 'nl-BE'; rec.interimResults = false;
  let heard = '';
  rec.onresult = (e) => { heard = e.results[0][0].transcript; };
  rec.onerror = (e) => {
    if (e.error === 'not-allowed' || e.error === 'service-not-allowed') { paused = true; say('Microfoon geweigerd. Sta hem toe bij de site-instellingen en herlaad.'); }
    else if (e.error === 'network') { paused = true; say('Spraakherkenning heeft geen verbinding. Tik om opnieuw te proberen.'); }
  };
  rec.onend = () => { rec = null; state = 'idle'; if (heard) ask(heard); else setTimeout(listen, 400); };
  state = 'listen';
  try { rec.start(); } catch (_) { state = 'idle'; }
}
let actx = null, playing = null;
const api = (body) => fetch('/api/robot', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'brain' }, body: JSON.stringify(body) });
function hush() {
  speechSynthesis.cancel();
  if (playing) { playing.onended = null; try { playing.stop(); } catch (_) {} playing = null; }
}
// Plays the server's voice; without it the phone's own voice.
async function speak(text, audio) {
  say(text); state = 'talk'; hush();
  let done = false, guard = 0, why = audio ? (actx ? '' : 'geen audio-uitgang') : 'geen geluid van de server';
  const next = () => { if (done) return; done = true; clearTimeout(guard); playing = null; state = 'idle'; setTimeout(listen, 300); };
  if (audio && actx) {
    try {
      await actx.resume();
      const buf = await actx.decodeAudioData(Uint8Array.from(atob(audio), (c) => c.charCodeAt(0)).buffer);
      playing = actx.createBufferSource(); playing.buffer = buf; analyser = actx.createAnalyser(); analyser.fftSize = 512; levels = new Uint8Array(analyser.fftSize); playing.connect(analyser); analyser.connect(actx.destination);
      playing.onended = next; guard = setTimeout(next, buf.duration * 1000 + 1500); playing.start();
      return;
    } catch (e) { why = 'afspelen mislukt: ' + e.name; }
  }
  say(text + ' (gsm-stem: ' + why + ')');   // never switch voices silently
  guard = setTimeout(next, 4000 + text.length * 110);   // some phones never fire "end"
  const u = new SpeechSynthesisUtterance(text); u.lang = 'nl-BE'; u.onend = next; u.onerror = next;
  speechSynthesis.speak(u);
}
async function greet(text) {
  let audio = null;
  try { audio = (await (await api({ say: text })).json()).audio; } catch (_) {}
  speak(text, audio);
}
async function ask(text) {
  if (state === 'think') return;
  if (rec) { rec.onend = null; rec.abort(); rec = null; }
  state = 'think'; say('Jij: ' + text);
  try {
    const r = await api({ text, history });
    if (r.status === 401) { state = 'idle'; paused = true; $('txt').textContent = 'Eerst inloggen: '; const a = document.createElement('a'); a.href = '/'; a.textContent = 'open je brain'; $('txt').append(a); return; }
    const j = await r.json();
    if (!r.ok) return speak(j.error || 'Er ging iets mis.');
    history.push({ me: true, t: text }, { me: false, t: j.answer });
    mood = j.mood && j.mood.length ? j.mood : ['blij'];
    speak(j.answer, j.audio);
  } catch (_) { speak('Ik kan de server niet bereiken.'); }
}

// Real full screen needs a tap, so it happens on Start (and again on the next tap if you left it).
function fullscreen() {
  const el = document.documentElement;
  if (!el.requestFullscreen || document.fullscreenElement) return false;
  el.requestFullscreen({ navigationUI: 'hide' }).catch(() => {});
  return true;
}
$('go').onclick = () => {
  running = true;
  fullscreen();
  const AC = window.AudioContext || window.webkitAudioContext; if (AC) { actx = actx || new AC(); actx.resume(); }   // must happen on the tap
  $('start').hidden = true; 
  if (navigator.wakeLock) { const wake = () => navigator.wakeLock.request('screen').catch(() => {}); wake(); document.addEventListener('visibilitychange', () => document.visibilityState === 'visible' && wake()); }
  start();
};
// Ask for camera and microphone up front, so the phone shows both questions before anything else happens.
async function start() {
  const md = navigator.mediaDevices;
  if (!md || !md.getUserMedia) { paused = true; return say('Deze browser geeft geen toegang tot camera en microfoon. Open de link in Chrome.'); }
  const ask1 = (c) => md.getUserMedia(c).then((s) => { s.getTracks().forEach((t) => t.stop()); return true; }, () => false);
  say('Sta camera en microfoon toe…');
  const mic = await ask1({ audio: true });
  const cam = await ask1({ video: { facingMode: 'user' } });
  say('');
  if (cam) follow().catch(() => say('De camera start niet, dus ik volg je niet.'));
  if (!mic) { paused = true; return say('Microfoon geblokkeerd. Tik op het slotje naast het adres, zet Microfoon en Camera op Toestaan en herlaad.'); }
  greet(SR ? 'Hallo! Zeg maar iets.' : 'Hallo! Deze browser verstaat geen spraak. Open mij in Chrome.');
}
cv.addEventListener('click', () => {
  if (!running || fullscreen()) return;
  if (state === 'talk') { hush(); state = 'idle'; paused = false; return void setTimeout(listen, 200); }
  paused = !paused;
  if (paused && rec) rec.abort();
  say(paused ? 'Gepauzeerd. Tik om verder te gaan.' : '');
  if (!paused) listen();
});
