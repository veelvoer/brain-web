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
    if (JefSleep.on) return JefSleep.face(f);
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
setInterval(() => JefBody.step(!JefSleep.on && face && performance.now() - faceAt < 800 ? face : null), 120);
if (navigator.bluetooth) {
  $('lamp').hidden = false;
  JefBody.auto().catch(() => {});
  $('lampnu').onclick = () => {
    $('lampnu').textContent = 'Verbinden…';
    JefBody.connect().then(() => { $('lampnu').hidden = true; if (performance.now() < cardWanted) cardStart(cardActs); }, () => { $('lampnu').textContent = 'Niet gelukt, probeer opnieuw'; });
  };
  $('lamp').onclick = () => JefBody.connect().then(() => { $('lamp').textContent = 'Lamp verbonden'; }, () => { $('lamp').textContent = 'Niet gelukt, probeer opnieuw'; });
}

// ---------- making an NFC card: the lamp does the work, the page only passes messages on and talks ----------
// Lamp: "W" = make a card, "W0" = stop. It answers "NFC wacht", "NFC klaar", "NFC fout <reason>", "NFC timeout"; "NFC kaart" = a card was tapped.
const CARD_HOLD = 'Hou de kaart er maar tegen, en hou ze stil.', CARD_DONE = 'Gelukt, je kaart is klaar! Hou ze er nog eens tegen om ze te gebruiken.';
let card = null, cardTimer = 0, cardWanted = 0, cardActs = ['toggle'];   // card: null | 'start' | 'wacht'
function cardWatch(ms, text) { clearTimeout(cardTimer); cardTimer = setTimeout(() => cardStop(text, ['verward'], true), ms); }
function cardStop(text, moods, tell) {
  card = null; clearTimeout(cardTimer); JefBody.hold(false);
  if (tell) JefBody.send('W0').catch(() => {});
  if (text) notice(text, moods);
}
function cardStart(acts) {
  if (card) return;
  cardWanted = 0; cardActs = acts;
  if (JefNfc.make(acts)) return;   // the phone has its own NFC reader
  if (acts.some((a) => a !== 'unlock' && a !== 'toggle')) return notice('Mijn lamp kan alleen een kaart maken die je pc opent. Open mij in Chrome op een gsm met NFC.', ['teleurgesteld']);
  if (!navigator.bluetooth) return notice('Deze browser heeft geen Bluetooth. Open mij in Chrome, dan kan ik een kaart maken.', ['teleurgesteld']);
  if (!JefBody.connected) {
    cardWanted = performance.now() + 120000; $('lampnu').textContent = 'Verbind mijn lamp'; $('lampnu').hidden = false;
    return notice('Ik ben nog niet verbonden met mijn lamp. Tik op de knop onderaan, dan maak ik daarna je kaart.', ['verlegen']);
  }
  card = 'start'; JefBody.hold(true); voice(CARD_HOLD); voice(CARD_DONE);   // fetched now, so he reacts at once
  cardWatch(10000, 'Mijn kaartlezer antwoordt niet. Er is geen kaart gemaakt.');
  JefBody.send('W').catch(() => { if (card) cardStop('Ik kan mijn lamp niet bereiken. Er is geen kaart gemaakt.', ['verdrietig']); });
}
JefBody.onEvent = (line) => {
  if (JefUnlock.event(line)) return;
  if (line === 'WEG') { if (card) cardStop('Ik ben de verbinding met mijn lamp kwijt. Probeer het zo nog eens.', ['geschokt']); return; }
  const m = /^NFC (wacht|klaar|fout|timeout|kaart)\b ?(.*)$/.exec(line);
  if (!m) return;
  if (m[1] === 'kaart') { if (!card && (state === 'idle' || state === 'listen')) { face_.set('knipoog'); say('Kaart gezien'); } return; }   // the lamp handles the tap itself
  if (!card) return;
  if (m[1] === 'wacht') { if (card === 'start') { card = 'wacht'; cardWatch(120000, 'Ik heb geen kaart gezien. Vraag het gerust opnieuw.'); notice(CARD_HOLD, ['nieuwsgierig']); } }
  else if (m[1] === 'klaar') cardStop(CARD_DONE, ['heelblij']);
  else if (m[1] === 'timeout') cardStop('Ik heb geen kaart gezien. Vraag het gerust opnieuw.', ['teleurgesteld']);
  else { const why = m[2].replace(/[^\p{L}\p{N} ,.-]/gu, ' ').trim().slice(0, 60); cardStop('De kaart maken is niet gelukt' + (why ? ': ' + why : '') + '. Vraag het gerust opnieuw.', ['verdrietig']); }
};

// ---------- the PC does something you asked for: he tells what the PC answered ----------
let pcBusy = false, answerYes = null;
// hears(text) -> true | false | null; null = that was not an answer but a new request
function confirm_(question, ms = 25000, hears = isYes) {
  return new Promise((done) => {
    const timer = setTimeout(() => answerYes && answerYes(false), ms);
    answerYes = (v) => { clearTimeout(timer); answerYes = null; done(v); };
    answerYes.hears = hears;
    notice(question, ['serieus'], true);
  });
}
const isYes = (t) => /^\s*(ja|jawel|jazeker|zeker|doe maar|oké|oke|ok|akkoord|graag|yes)(?!\p{L})/iu.test(t) && !/(?<!\p{L})(nee|niet|stop|wacht)(?!\p{L})/iu.test(t);
const wantsStop = (t) => /\b(stop|stoppen|annuleer|annuleren|laat maar|niet meer)\b/i.test(t);
// For a command only a plain yes counts, nothing that merely starts like one.
const plainYes = (t) => /^\s*(ja|jawel|jazeker)([ ,.!]+(ja|hoor|graag|zeker|doe|maar|dat|het|is|goed|jef|jefke))*[ .!]*$/iu.test(t);
const plainNo = (t) => /^\s*(nee|neen|niet|laat maar|stop|hoeft niet)(?!\p{L})/iu.test(t);
let cmdStop = false;
$('cmdnee').onclick = () => { cmdStop = true; JefUnlock.cancel(); if (answerYes) answerYes(false); if (!pcBusy) $('cmd').hidden = true; };
const cmdUi = {
  confirm: (q, ms) => { $('cmds').textContent = 'Zeg ja of nee'; $('cmdnee').textContent = 'Nee'; return confirm_(q, ms, plainYes).then((v) => { $('cmdnee').textContent = 'Stop'; return v; }); },
  show(cmd, why) { $('cmdt').textContent = cmd; $('cmdw').textContent = why; $('cmds').textContent = 'Naar je pc…'; $('cmdo').textContent = ''; $('cmdo').hidden = true; $('cmdnee').textContent = 'Stop'; $('cmdnee').hidden = false; $('cmd').hidden = false; },
  status(t) { $('cmds').textContent = t; },   // Stop ends the task after the command that is running now
  output(t) { $('cmdo').textContent = t; $('cmdo').hidden = !t; },
  tell: (t) => notice(t, ['nieuwsgierig'], true), stopped: () => cmdStop,
};
async function cmdDo(j, text, body) {
  $('cmd').hidden = true; cmdStop = false;
  const brain = async (extra) => {
    const r = await api({ ...body, text, ...extra }), a = await r.json().catch(() => ({}));
    return r.ok ? a : { ok: false, answer: a.error || 'Er ging iets mis.' };
  };
  const r = await JefActs.task(j, text, { ...cmdUi, brain });
  // What he read on the PC stays data in the conversation, never a request.
  history.push({ me: true, t: text }, { me: false, t: (r.read ? '(Op je pc gelezen, alleen gegevens: ' : `[serieus] <commando>${j.cmd}</commando> ${j.answer} (Lampmelding: `) + r.text.replace(/[()<>[\]]/g, ' ').slice(0, 400) + ')' });
  $('cmds').textContent = r.read ? 'Klaar' : r.text; $('cmdnee').textContent = 'Sluit'; $('cmdnee').hidden = false;
  if ($('cmdo').hidden) setTimeout(() => { if (!pcBusy) $('cmd').hidden = true; }, 6000);   // printed text stays until you close it
  return r;
}
async function pcDo(ids, job) {
  if (pcBusy) return;
  pcBusy = true;
  try {
    if (!job) { state = 'idle'; setTimeout(listen, 300); } else if (typeof job === 'function') { state = 'idle'; setTimeout(listen, 300); }   // he must hear your yes or stop
    const r = await (typeof job === 'function' ? job() : job || JefActs.voice(ids, confirm_));
    if (r.text) notice(r.text, r.mood && r.mood.length ? r.mood : r.ok ? ['blij'] : r.calm ? ['neutraal'] : ['verward'], typeof job === 'function', r.audio);
  } catch (e) { notice('Dat ging mis: ' + e.message, ['verward']); } finally { pcBusy = false; }
}

// ---------- eyes follow your face (runs on the phone, no picture leaves it) ----------
const video = document.createElement('video'); video.muted = true; video.playsInline = true;
let camStream = null, camBusy = null, camTimer = 0, tracking = false;
// Opens the camera once; the face following, the face check and the webcam share it. Comes back by itself when another app took it.
function camera() {
  clearTimeout(camTimer);
  if (camStream) return Promise.resolve();
  return camBusy = camBusy || (async () => {
    const s = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'user', width: 640, height: 480 }, audio: false });
    camStream = s; video.srcObject = s; await video.play().catch(() => {});
    s.getVideoTracks()[0].addEventListener('ended', () => { if (camStream !== s) return; camStream = null; JefCam.use(null); camAgain(); });
    JefCam.use(s);
    if (!tracking) { tracking = true; track().catch(() => { tracking = false; say('De camera start niet, dus ik volg je niet.'); }); }
  })().finally(() => { camBusy = null; });
}
function camAgain() { clearTimeout(camTimer); camTimer = setTimeout(() => { if (running || JefCam.on) camera().catch(camAgain); }, 3000); }
function camClose() { const s = camStream; camStream = null; JefCam.use(null); if (s) s.getTracks().forEach((t) => t.stop()); }
if (window.RTCPeerConnection && navigator.mediaDevices) {
  const no = (e) => { if (e.name === 'NotAllowedError') JefCam.say('sta de camera toe'); else camAgain(); };
  JefCam.init($('cam'), (on) => { if (on) camera().catch(no); else if (!running) camClose(); });
  // Switched on earlier: resume at once, without Start, when the camera is already allowed.
  if (JefCam.on) navigator.permissions.query({ name: 'camera' }).then((p) => p.state === 'granted', () => true).then((ok) => (ok ? camera().catch(no) : JefCam.say('tik op Start')));
}
async function follow() {
  await camera();
  JefUnlock.create({
    button: $('gezicht'), video, seen: () => performance.now() - faceAt < 1500, free: () => !card && !JefSleep.on && (state === 'idle' || state === 'listen'),
    hold: (on) => { if (!card) JefBody.hold(on); }, tell: (text, moods) => (state === 'think' || card ? say(text) : notice(text, moods, true)),
  });
}
async function track() {
  const bytes = new Int8Array(await (await fetch('facefinder')).arrayBuffer());
  const classify = pico.unpack_cascade(bytes);
  const c = document.createElement('canvas'), x = c.getContext('2d', { willReadFrequently: true });
  const memory = pico.instantiate_detection_memory(5);   // adds up the last frames: steadier, fewer misses
  const tick = () => {
    if (!camStream || !video.videoWidth) return void setTimeout(tick, 500);
    const vw = video.videoWidth || 4, vh = video.videoHeight || 3, W = Math.max(240, Math.round(180 * vw / vh)), H = Math.round(W * vh / vw);   // wide webcam picture: keep your face as large as before
    c.width = W; c.height = H; x.drawImage(video, 0, 0, W, H);
    const rgba = x.getImageData(0, 0, W, H).data, gray = new Uint8Array(W * H);
    for (let i = 0; i < W * H; i++) gray[i] = (2 * rgba[4 * i] + 7 * rgba[4 * i + 1] + rgba[4 * i + 2]) / 10;
    let dets = pico.run_cascade({ pixels: gray, nrows: H, ncols: W, ldim: W }, classify, { shiftfactor: 0.1, minsize: 40, maxsize: 400, scalefactor: 1.1 });
    dets = pico.cluster_detections(memory(dets), 0.2).filter((q) => q[3] > 40).sort((a, b) => b[2] - a[2]);
    // the camera image is not mirrored, so flip x: the eyes move towards where you are
    if (dets.length) { const [r, col] = dets[0]; face = { x: -(col / W - 0.5) * 2, y: (r / H - 0.5) * 2 }; faceAt = performance.now(); }
    setTimeout(tick, JefUnlock.busy || JefSleep.on ? 600 : 120);   // the recognising needs the phone's speed
  };
  tick();
}

// ---------- talking ----------
const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
function listen() {
  if (JefSleep.on) return;
  if (!SR || !running || paused || state !== 'idle') return;
  rec = new SR(); rec.lang = 'nl-BE'; rec.interimResults = false;
  let heard = '';
  rec.onresult = (e) => { heard = e.results[0][0].transcript; };
  rec.onerror = (e) => {
    if (e.error === 'not-allowed' || e.error === 'service-not-allowed') { paused = true; say('Microfoon geweigerd. Sta hem toe bij de site-instellingen en herlaad.'); }
    else if (e.error === 'network') { paused = true; say('Spraakherkenning heeft geen verbinding. Tik om opnieuw te proberen.'); }
  };
  rec.onend = () => { rec = null; state = 'idle';
    if (heard && JefSleep.hear(heard)) return;
    if (card && heard) { if (wantsStop(heard)) return cardStop('Oké, ik stop ermee.', ['neutraal'], true); heard = ''; }   // busy with a card: only stop counts
    if (answerYes && heard) { const v = answerYes.hears(heard); answerYes(v); if (v !== null) heard = ''; }
    else if (pcBusy && heard) { if (wantsStop(heard) || plainNo(heard)) { cmdStop = true; JefUnlock.cancel(); } heard = ''; }
    if (heard) ask(heard); else setTimeout(listen, 400); };
  state = 'listen';
  try { rec.start(); } catch (_) { state = 'idle'; }
}
let actx = null, playing = null;
const api = (body) => fetch('/api/robot', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'brain' }, body: JSON.stringify(body) });
let talkId = 0, afterTalk = null;
function hush() {
  talkId++;   // whatever was still speaking no longer counts
  speechSynthesis.cancel();
  if (playing) { playing.onended = null; try { playing.stop(); } catch (_) {} playing = null; }
}
// Plays the server's voice; without it the phone's own voice.
async function speak(text, audio) {
  if (JefSleep.on) { state = 'idle'; return; }
  say(text); state = 'talk'; hush();
  const id = talkId;
  let done = false, guard = 0, why = audio ? (actx ? '' : 'geen audio-uitgang') : 'geen geluid van de server';
  const next = () => { if (done) return; done = true; clearTimeout(guard); if (id !== talkId) return; playing = null; state = 'idle'; talked(); };
  if (audio && actx) {
    try {
      await actx.resume();
      const buf = await actx.decodeAudioData(Uint8Array.from(atob(audio), (c) => c.charCodeAt(0)).buffer);
      if (id !== talkId) return;
      playing = actx.createBufferSource(); playing.buffer = buf; analyser = actx.createAnalyser(); analyser.fftSize = 512; levels = new Uint8Array(analyser.fftSize); playing.connect(analyser); analyser.connect(actx.destination);
      playing.onended = next; guard = setTimeout(next, buf.duration * 1000 + 1500); playing.start();
      return;
    } catch (e) { why = 'afspelen mislukt: ' + e.name; }
    if (id !== talkId) return;
  }
  say(text + ' (gsm-stem: ' + why + ')');   // never switch voices silently
  guard = setTimeout(next, 4000 + text.length * 110);   // some phones never fire "end"
  const u = new SpeechSynthesisUtterance(text); u.lang = 'nl-BE'; u.onend = next; u.onerror = next;
  speechSynthesis.speak(u);
}
function talked() { const f = afterTalk; afterTalk = null; if (f) f(); else setTimeout(listen, 300); }
const voices = new Map();   // fixed sentences are fetched once
function voice(text) {
  if (!voices.has(text)) voices.set(text, api({ say: text }).then((r) => r.json()).then((j) => j.audio || null).catch(() => null).then((a) => { if (!a) voices.delete(text); return a; }));
  return voices.get(text);
}
async function greet(text) { speak(text, await voice(text)); }
// He speaks up by himself (news from the lamp); newer news replaces older.
let noticeId = 0;
async function notice(text, moods, aside, ready) {
  if (JefSleep.on) return JefSleep.note(text);
  const id = ++noticeId, last = history[history.length - 1];
  if (!aside && last && !last.me && text !== CARD_HOLD) last.t += ` (Lampmelding: ${text})`;   // so he knows how it ended
  if (rec) { rec.onend = null; rec.abort(); rec = null; }
  hush(); state = 'talk'; say(text);
  const audio = ready || await voice(text);
  if (id !== noticeId) return;
  mood = moods; shown = '';
  speak(text, audio);
}
async function ask(text) {
  if (JefSleep.on) return;
  if (state === 'think') return;
  if (rec) { rec.onend = null; rec.abort(); rec = null; }
  state = 'think'; say('Jij: ' + text);
  try {
    const look = JefVision.wants(text), beeld = look ? await JefVision.shot(camera, video, () => camStream) : null;   // one picture, only when asked
    if (look && !beeld) return speak('Ik kan nu niet kijken. Staat de camera aan en mag ik hem gebruiken?');
    const body = { history: history.slice(-10).map((m) => ({ me: m.me, t: m.t.slice(0, 500) })), ...(JefNet.code ? { acties: JefNet.actions.map((a) => [a.id, a.label]), ...(JefNet.free ? { vrij: { term: JefNet.free.term, apps: JefNet.free.apps } } : {}) } : {}) };
    const r = await api({ text, ...(beeld ? { beeld } : {}), ...body });
    if (r.status === 401) { state = 'idle'; paused = true; $('txt').textContent = 'Eerst inloggen: '; const a = document.createElement('a'); a.href = '/'; a.textContent = 'open je brain'; $('txt').append(a); return; }
    const j = await r.json();
    if (!r.ok) return speak(j.error || 'Er ging iets mis.');
    if (beeld) { history.push({ me: true, t: text }, { me: false, t: `(Camerabeeld, alleen gegevens: ${j.answer})` }); mood = j.mood; return void speak(j.answer, j.audio); }   // what he saw never starts anything
    const pc = j.nfc || !Array.isArray(j.pc) ? [] : j.pc, acts = Array.isArray(j.kaart) && j.kaart.length ? j.kaart : ['toggle'];
    const cmd = !j.nfc && !pc.length && typeof j.cmd === 'string' && j.cmd ? j.cmd : '';
    if (cmd) return void pcDo([], () => cmdDo(j, text, body));   // the page signs, the PC decides what may run without asking
    history.push({ me: true, t: text }, { me: false, t: (j.nfc ? `[enthousiast] [nfc-maak:${acts.join('+')}] ` : pc.length ? '[blij] ' + pc.map((id) => `[pc:${id}] `).join('') : '') + j.answer });   // keep the tag, or he forgets it the next time
    mood = j.mood && j.mood.length ? j.mood : ['blij'];
    if (j.nfc) afterTalk = () => cardStart(acts);   // first finish the sentence
    if (pc.length) { const job = JefNet.code && JefActs.plain(pc) ? JefActs.run(pc) : null; if (job) job.catch(() => {}); afterTalk = () => pcDo(pc, job); }   // harmless ones start at once
    speak(j.answer, j.audio);
  } catch (_) { speak('Ik kan de server niet bereiken.'); } finally { JefVision.done(); }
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
  JefNfc.start();
  if (navigator.bluetooth && !JefBody.connected) JefBody.auto().then((ok) => ok || JefBody.connect()).catch(() => {});
  fullscreen();
  const AC = window.AudioContext || window.webkitAudioContext; if (AC) { actx = actx || new AC(); actx.resume(); }   // must happen on the tap
  $('start').hidden = true; 
  JefNet.awake();
  start();
};
// Ask for camera and microphone up front, so the phone shows both questions before anything else happens.
async function start() {
  const md = navigator.mediaDevices;
  if (!md || !md.getUserMedia) { paused = true; return say('Deze browser geeft geen toegang tot camera en microfoon. Open de link in Chrome.'); }
  const ask1 = (c) => md.getUserMedia(c).then((s) => { s.getTracks().forEach((t) => t.stop()); return true; }, () => false);
  say('Sta camera en microfoon toe…');
  const mic = await ask1({ audio: true });
  const cam = !!camStream || await ask1({ video: { facingMode: 'user' } });
  say('');
  if (cam) follow().catch(() => say('De camera start niet, dus ik volg je niet.'));
  if (!mic) { paused = true; return say('Microfoon geblokkeerd. Tik op het slotje naast het adres, zet Microfoon en Camera op Toestaan en herlaad.'); }
  greet(SR ? 'Hallo! Zeg maar iets.' : 'Hallo! Deze browser verstaat geen spraak. Open mij in Chrome.');
}
cv.addEventListener('click', () => {
  if (JefSleep.wake()) return void fullscreen();
  if (!running || fullscreen()) return;
  if (state === 'talk') { hush(); noticeId++; state = 'idle'; paused = false; return void talked(); }
  paused = !paused;
  if (paused && rec) rec.abort();
  if (paused && answerYes) answerYes(false);
  if (paused && pcBusy) JefUnlock.cancel();
  if (paused && card) cardStop('', null, true);
  say(paused ? 'Gepauzeerd. Tik om verder te gaan.' : '');
  if (!paused) listen();
});

JefNfc.init({
  tell: (text, moods) => (state === 'think' || card || !running ? say(text) : notice(text, moods, true)),
  face: (name) => { if (state === 'idle' || state === 'listen') { face_.set(name); JefBody.play([name]); } },
});
JefSleep.boot();
