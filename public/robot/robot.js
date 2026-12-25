'use strict';
const $ = (id) => document.getElementById(id);
const cv = $('c'), g = cv.getContext('2d');
let state = 'idle';                 // idle | listen | think | talk
let running = false, paused = false, face = null, faceAt = 0, rec = null;
const history = [];
const eye = { x: 0, y: 0, h: 1 }, want = { x: 0, y: 0, h: 1 };
let blink = 0, nextBlink = 2, nextLook = 1, last = 0;
const say = (t) => { $('txt').textContent = t; };

function draw(ms) {
  const t = ms / 1000, dt = Math.min(0.05, t - last); last = t;
  const d = window.devicePixelRatio || 1, W = innerWidth, H = innerHeight;
  if (cv.width !== Math.round(W * d) || cv.height !== Math.round(H * d)) { cv.width = Math.round(W * d); cv.height = Math.round(H * d); }
  g.setTransform(d, 0, 0, d, 0, 0);
  g.fillStyle = '#000'; g.fillRect(0, 0, W, H);
  if (t > nextBlink) { blink = 1; nextBlink = t + 2.5 + Math.random() * 4; }
  blink = Math.max(0, blink - dt * 6);
  want.h = state === 'listen' ? 1.12 : state === 'think' ? 0.7 : state === 'talk' ? 1 + 0.08 * Math.sin(t * 12) : 1;
  if (face && performance.now() - faceAt < 800) { want.x = face.x; want.y = face.y; }
  else if (t > nextLook) { want.x = (Math.random() - 0.5) * 1.2; want.y = (Math.random() - 0.5) * 0.6; nextLook = t + 1.5 + Math.random() * 3; }
  if (state === 'think') { want.x = 0.5 * Math.sin(t * 2); want.y = -0.6; }
  for (const k in eye) eye[k] += (want[k] - eye[k]) * Math.min(1, dt * 10);
  const u = Math.min(W / 100, H / 70);
  const open = 1 - Math.sin(Math.min(1, blink) * Math.PI);
  g.fillStyle = state === 'listen' ? '#ffd7bd' : '#dcebf0';
  for (const s of [-1, 1]) {
    const w = 17 * u, h = Math.max(2 * u, 30 * u * eye.h * open), r = Math.min(w, h) / 2;
    const x = W / 2 + s * 22 * u + eye.x * 15 * u - w / 2, y = H / 2 + eye.y * 14 * u - h / 2;
    g.beginPath(); g.moveTo(x + r, y);
    g.arcTo(x + w, y, x + w, y + h, r); g.arcTo(x + w, y + h, x, y + h, r);
    g.arcTo(x, y + h, x, y, r); g.arcTo(x, y, x + w, y, r); g.fill();
  }
  requestAnimationFrame(draw);
}
requestAnimationFrame(draw);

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
  let done = false, guard = 0;
  const next = () => { if (done) return; done = true; clearTimeout(guard); playing = null; state = 'idle'; setTimeout(listen, 300); };
  if (audio && actx) {
    try {
      await actx.resume();
      const buf = await actx.decodeAudioData(Uint8Array.from(atob(audio), (c) => c.charCodeAt(0)).buffer);
      playing = actx.createBufferSource(); playing.buffer = buf; playing.connect(actx.destination);
      playing.onended = next; guard = setTimeout(next, buf.duration * 1000 + 1500); playing.start();
      return;
    } catch (_) { /* fall back to the phone voice */ }
  }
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
