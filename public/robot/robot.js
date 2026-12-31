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
      else if (speechSynthesis.speaking) level = Math.abs(Math.sin(t * 11)) * 0.6;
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
  tell: (t) => { if (!cmdStop) notice(t, ['nieuwsgierig'], true); }, stopped: () => cmdStop,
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
  pcBusy = true; const mine = turn;
  try {
    if (!job) { state = 'idle'; setTimeout(listen, 300); } else if (typeof job === 'function') { state = 'idle'; setTimeout(listen, 300); }   // he must hear your yes or stop
    const r = await (typeof job === 'function' ? job() : job || JefActs.voice(ids, confirm_));
    if (mine !== turn) return;   // you interrupted him: not a word about it any more
    if (r.text) notice(r.text, r.mood && r.mood.length ? r.mood : r.ok ? ['blij'] : r.calm ? ['neutraal'] : ['verward'], typeof job === 'function', r.audio);
  } catch (e) { if (mine === turn) notice('Dat ging mis: ' + e.message, ['verward']); } finally { pcBusy = false; }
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

// ---------- listening: only after "hey Jefke" or a tap, for one request ----------
const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
const HEAR = 7000, QUIET = 800, QUICK = 500;   // ms: nothing said, end of a sentence, end of a fixed request
let turn = 0, asked = -1e9, ctl = null;        // turn: goes up when you interrupt; asked: when you called him
// Is there a reason to listen? You called, or he is waiting for you: yes or no, or stop while he is busy for you.
const wanted = () => performance.now() - asked < 12000 || !!answerYes || !!card || pcBusy;
function dropRec() { if (rec) { const r = rec; rec = null; clearTimeout(r.timer); clearTimeout(r.limit); r.onend = r.onresult = r.onerror = null; r.abort(); } }
function listen() {
  if (JefSleep.on || !SR || !running || paused || state !== 'idle' || rec) return;
  if (!wanted()) return rest();
  JefSleep.micClose();   // one at a time
  const r = rec = new SR(); r.lang = 'nl-BE'; r.interimResults = true;
  let heard = '', final = false, ended = false;
  const over = () => { if (rec !== r) return; dropRec(); state = 'idle'; got(heard); };
  r.onresult = (e) => {
    const all = Array.from(e.results), t = all.map((x) => x[0].transcript).join(' ').trim();
    ended = all.every((x) => x.isFinal !== false); final = ended && all.every((x) => x[0].confidence !== 0);   // Android calls half sentences final, with confidence 0
    if (final && t) { heard = t; if (!answerYes) return over(); }
    if (t === heard && !final) return;
    heard = t; clearTimeout(r.limit); clearTimeout(r.timer);
    const f = !answerYes && JefFast.match(t); if (f && f.say) voice(f.say);   // already fetched while waiting for the end of the sentence
    // For a yes or no only the final text counts, never a half sentence.
    r.timer = setTimeout(() => { if (final || !answerYes) over(); else r.stop(); }, answerYes ? (final ? 0 : 1200) : JefFast.sure(t) ? QUICK : QUIET);
  };
  r.onerror = (e) => {
    if (e.error === 'not-allowed' || e.error === 'service-not-allowed') { paused = true; say('Microfoon geweigerd. Sta hem toe bij de site-instellingen en herlaad.'); }
    else if (e.error === 'network') { asked = -1e9; say('Spraakherkenning heeft geen verbinding. Probeer het zo nog eens.'); }
  };
  r.onend = () => { if (answerYes && !ended) heard = ''; over(); };
  if (!answerYes && !card && !pcBusy) r.limit = setTimeout(() => { heard = ''; asked = -1e9; over(); }, HEAR);
  state = 'listen';
  try { r.start(); } catch (_) { dropRec(); state = 'idle'; setTimeout(listen, 400); }
}
const QUIET_ = /^(?:stop|stop maar|stil|wees stil|zwijg|hou op|hou je mond|laat maar|niets|genoeg|ok stop|oké stop)[ .!]*$/i;
async function got(heard) {
  heard = heard.replace(/^\s*(?:h[eéè]y?|hee|hallo)?[ ,]*(?:jef|jeff|jefke|jeffke|jefken|chefke|sjefke)(?!\p{L})[ ,.!]*/iu, '') || (answerYes ? heard : '');
  if (!heard) { if (performance.now() - asked > 4000) asked = -1e9; if (wanted()) setTimeout(listen, 400); else rest(300); return; }
  asked = -1e9;
  if (JefSleep.hear(heard)) return;
  if (card) { if (wantsStop(heard)) return cardStop('Oké, ik stop ermee.', ['neutraal'], true); return void setTimeout(listen, 400); }   // busy with a card: only stop counts
  if (answerYes) { const v = answerYes.hears(heard); answerYes(v); if (v !== null) return void setTimeout(listen, 400); }
  else if (pcBusy && !cmdStop) { if (wantsStop(heard) || plainNo(heard)) { cmdStop = true; JefUnlock.cancel(); } return void setTimeout(listen, 400); }
  if (QUIET_.test(heard)) { say('Oké.'); return rest(); }
  const mine = turn;
  for (let i = 0; pcBusy && i < 80; i++) await new Promise((f) => setTimeout(f, 100));   // the interrupted job is ending
  if (mine === turn && state === 'idle') ask(heard);
}
// Nothing to do: only the ear on this phone is open.
let restTimer = 0;
function rest(ms = 4000) { clearTimeout(restTimer); restTimer = setTimeout(() => { if (running && !paused && !JefSleep.on && state === 'idle' && !wanted()) say(JefSleep.hint()); }, ms); }
// "Hey Jefke" or a tap. Whatever he was saying or about to do stops; a question that was still open counts as no.
function called() {
  turn++; if (ctl) ctl.abort();
  JefSleep.stay(); afterTalk = null; noticeId++; hush(); dropRec(); JefVision.done();
  if (answerYes) answerYes(false);
  if (pcBusy) { cmdStop = true; JefUnlock.cancel(); }
  state = 'idle'; paused = false; asked = performance.now(); say('Ik luister\u2026'); beep();
  listen(); warm();
}
function beep() {
  if (!actx) return;
  try {
    const o = actx.createOscillator(), v = actx.createGain(), t = actx.currentTime;
    o.frequency.value = 880; v.gain.setValueAtTime(0.0001, t); v.gain.exponentialRampToValueAtTime(0.12, t + 0.015); v.gain.exponentialRampToValueAtTime(0.0001, t + 0.11);
    o.connect(v); v.connect(actx.destination); o.start(t); o.stop(t + 0.12);
  } catch (_) {}
}

// ---------- talking ----------
let actx = null, playing = null;
const api = (body, signal) => fetch('/api/robot', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'brain' }, body: JSON.stringify(body), signal });
const pcInfo = () => (JefNet.code ? { acties: JefNet.actions.map((a) => [a.id, a.label]), ...(JefNet.free ? { vrij: { term: JefNet.free.term, apps: JefNet.free.apps } } : {}) } : {});
// The server keeps the notes and the voice ready, so the first question is as fast as the next. No sound or text of yours is sent.
const warm = () => { api({ warm: true, ...pcInfo() }).catch(() => {}); };
setInterval(() => { if (running && !JefSleep.on && document.visibilityState === 'visible') warm(); }, 300000);
let talkId = 0, afterTalk = null;
function hush() {
  talkId++;   // whatever was still speaking no longer counts
  speechSynthesis.cancel();
  if (playing) { playing.onended = null; try { playing.stop(); } catch (_) {} playing = null; }
}
// Without the silence that the voice puts before and after each sentence.
function edges(buf) {
  const d = buf.getChannelData(0), n = d.length; let a = 0, b = n - 1;
  while (a < n && Math.abs(d[a]) < 0.008) a += 16;
  while (b > a && Math.abs(d[b]) < 0.008) b -= 16;
  if (a >= b) return [0, buf.duration];
  const from = Math.max(0, a / buf.sampleRate - 0.03); return [from, Math.min(buf.duration, b / buf.sampleRate + 0.12) - from];
}
// Sentences one after the other, each as soon as it is there. Plays the server's voice; without it the phone's own voice.
function talker() {
  hush(); const id = talkId; let last = Promise.resolve();
  async function one(text, audio, buf) {
    if (id !== talkId) return;
    let why = audio ? (actx ? '' : 'geen audio-uitgang') : 'geen geluid van de server';
    if (buf) try {
      const b = await buf; await actx.resume(); if (id !== talkId) return;
      const [from, len] = edges(b);
      state = 'talk'; say(text);
      playing = actx.createBufferSource(); playing.buffer = b; analyser = actx.createAnalyser(); analyser.fftSize = 512; levels = new Uint8Array(analyser.fftSize); playing.connect(analyser); analyser.connect(actx.destination);
      return await new Promise((done) => { const t = setTimeout(done, len * 1000 + 1500); playing.onended = () => { clearTimeout(t); done(); }; playing.start(0, from, len); });
    } catch (e) { why = 'afspelen mislukt: ' + e.name; }
    if (id !== talkId) return;
    state = 'talk'; say(text + ' (gsm-stem: ' + why + ')');   // never switch voices silently
    await new Promise((done) => {
      const t = setTimeout(done, 4000 + text.length * 110), u = new SpeechSynthesisUtterance(text);   // some phones never fire "end"
      u.lang = 'nl-BE'; u.onend = u.onerror = () => { clearTimeout(t); done(); }; speechSynthesis.speak(u);
    });
  }
  return {
    add(text, audio) {
      const buf = audio && actx ? actx.decodeAudioData(Uint8Array.from(atob(audio), (c) => c.charCodeAt(0)).buffer) : null; if (buf) buf.catch(() => {});
      last = last.then(() => one(text, audio, buf));
    },
    end() { last = last.then(() => { if (id !== talkId) return; playing = null; state = 'idle'; talked(); }); },
  };
}
function speak(text, audio) {
  if (JefSleep.on) { state = 'idle'; return; }
  const v = talker(); say(text); state = 'talk'; v.add(text, audio); v.end();
}
function talked() { const f = afterTalk; afterTalk = null; if (f) f(); else setTimeout(listen, 200); }
const voices = new Map();   // fixed sentences are fetched once
function voice(text) {
  if (!voices.has(text)) voices.set(text, api({ say: text }).then((r) => r.json()).then((j) => j.audio || null).catch(() => null).then((a) => { if (!a) voices.delete(text); return a; }));
  return voices.get(text);
}
// What he says most after a fixed request, fetched beforehand one by one.
async function fixedVoices() {
  for (const t of ['Oké, ik doe het niet.', 'Oké, gestopt.', ...JefNet.actions.filter((a) => a.flags === '').map((a) => `Gelukt: ${a.label}.`)].slice(0, 16)) { if (state !== 'think') await voice(t); }
}
async function greet(text) { speak(text, await voice(text)); }
// He speaks up by himself (news from the lamp); newer news replaces older.
let noticeId = 0;
async function notice(text, moods, aside, ready) {
  if (JefSleep.on) return JefSleep.note(text);
  const id = ++noticeId, last = history[history.length - 1];
  if (!aside && last && !last.me && text !== CARD_HOLD) last.t += ` (Lampmelding: ${text})`;   // so he knows how it ended
  dropRec();
  hush(); state = 'talk'; say(text);
  const mine = turn, audio = ready || await voice(text);
  if (id !== noticeId || mine !== turn) return;
  mood = moods; shown = '';
  speak(text, audio);
}
async function lines(r, on) {
  const from = r.body.getReader(), d = new TextDecoder(); let b = '';
  for (;;) { const { done, value } = await from.read(); if (done) return; b += d.decode(value, { stream: true }); let i; while ((i = b.indexOf('\n')) >= 0) { const l = b.slice(0, i); b = b.slice(i + 1); if (l.trim()) on(JSON.parse(l)); } }
}
async function ask(text) {
  if (JefSleep.on || state === 'think') return;
  dropRec(); clearTimeout(restTimer);
  state = 'think'; say('Jij: ' + text);
  const mine = turn, said = []; ctl = new AbortController();
  const body = { history: history.slice(-10).map((m) => ({ me: m.me, t: m.t.slice(0, 500) })), ...pcInfo() };
  const actions = (pc) => { const job = JefNet.code && JefActs.plain(pc) ? JefActs.run(pc) : null; if (job) job.catch(() => {}); return job; };   // harmless ones start at once
  try {
    const fast = JefFast.match(text);
    if (fast && fast.say) { history.push({ me: true, t: text }, { me: false, t: '[blij] ' + fast.say }); mood = ['blij']; const a = await voice(fast.say); return void (mine === turn && speak(fast.say, a)); }
    if (fast && fast.cmd) return void pcDo([], () => cmdDo({ cmd: fast.cmd, soort: 'kijk', answer: fast.answer }, text, body));
    if (fast) { history.push({ me: true, t: text }, { me: false, t: '[blij] ' + fast.ids.map((id) => `[pc:${id}] `).join('') + 'Oké, ik doe het.' }); return void pcDo(fast.ids, actions(fast.ids)); }   // he only tells how it ended
    const look = JefVision.wants(text), beeld = look ? await JefVision.shot(camera, video, () => camStream) : null;   // one picture, only when asked
    if (mine !== turn) return;
    if (look && !beeld) return speak('Ik kan nu niet kijken. Staat de camera aan en mag ik hem gebruiken?');
    const r = await api({ text, stroom: true, ...(beeld ? { beeld } : {}), ...body }, ctl.signal);
    if (r.status === 401) { state = 'idle'; paused = true; $('txt').textContent = 'Eerst inloggen: '; const a = document.createElement('a'); a.href = '/'; a.textContent = 'open je brain'; $('txt').append(a); return; }
    let j = null, voice_ = null;
    if (/event-stream/.test(r.headers.get('Content-Type') || '')) {
      await lines(r, (o) => {
        if (mine !== turn || JefSleep.on) return;
        if (o.klaar) { j = o.klaar; return; }
        if (!voice_) { voice_ = talker(); mood = o.mood && o.mood.length ? o.mood : ['blij']; shown = ''; }
        said.push(o.zin); voice_.add(o.zin, o.audio);
      });
      if (mine === turn && (!j || j.error)) j = { answer: (j && j.error) || 'De verbinding viel weg.', mood: ['verward'] };
    } else j = await r.json();
    if (mine !== turn) return;
    if (!r.ok) return speak(j.error || 'Er ging iets mis.');
    if (beeld) { history.push({ me: true, t: text }, { me: false, t: `(Camerabeeld, alleen gegevens: ${j.answer})` }); mood = j.mood; return void speak(j.answer, j.audio); }   // what he saw never starts anything
    const finish = (then) => { if (voice_) { const left = j.rest === undefined ? j.answer : j.rest; afterTalk = then; if (left) voice_.add(left, j.audio); voice_.end(); } else { mood = j.mood && j.mood.length ? j.mood : ['blij']; afterTalk = then; speak(j.answer, j.audio); } };
    const pc = j.nfc || !Array.isArray(j.pc) ? [] : j.pc, acts = Array.isArray(j.kaart) && j.kaart.length ? j.kaart : ['toggle'];
    const cmd = !j.nfc && !pc.length && typeof j.cmd === 'string' && j.cmd ? j.cmd : '';
    if (cmd) { const go = () => pcDo([], () => cmdDo(j, text, body)); if (!voice_) return void go(); j.rest = ''; return finish(go); }   // the page signs, the PC decides what may run without asking
    history.push({ me: true, t: text }, { me: false, t: (j.nfc ? `[enthousiast] [nfc-maak:${acts.join('+')}] ` : pc.length ? '[blij] ' + pc.map((id) => `[pc:${id}] `).join('') : '') + j.answer });   // keep the tag, or he forgets it the next time
    let then = null;
    if (j.nfc) then = () => cardStart(acts);   // first finish the sentence
    else if (pc.length) { const job = actions(pc); then = () => pcDo(pc, job); }
    else if (/\?\s*$/.test(j.answer)) then = () => { asked = performance.now(); listen(); };   // he asks you something: one answer without "hey Jefke"
    finish(then);
  } catch (_) { if (mine === turn) speak('Ik kan de server niet bereiken.'); }
  finally { if (mine === turn) JefVision.done(); else if (said.length) history.push({ me: true, t: text }, { me: false, t: said.join(' ') + ' (onderbroken)' }); }
}

// What you rarely need sits behind one button.
const menu = (open) => { $('menu').hidden = !open; $('meer').setAttribute('aria-expanded', String(open)); };
$('meer').onclick = () => menu($('menu').hidden);
for (const id of ['gezicht', 'nfc']) $(id).addEventListener('click', () => menu(false));
cv.addEventListener('click', () => menu(false));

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
  warm(); setTimeout(fixedVoices, 4000);
  greet(SR ? 'Hallo! Zeg hey Jefke als je me nodig hebt.' : 'Hallo! Deze browser verstaat geen spraak. Open mij in Chrome.');
}
cv.addEventListener('click', () => {
  if (JefSleep.wake()) return void fullscreen();
  if (!running) return;
  fullscreen();
  if (state !== 'listen') return called();   // also stops him in the middle of a sentence
  // a tap while he listens: never mind
  turn++; asked = -1e9; dropRec(); state = 'idle';
  if (answerYes) answerYes(false);
  if (pcBusy) { cmdStop = true; JefUnlock.cancel(); }
  if (card) cardStop('', null, true);
  say('Oké.'); rest();
});

JefNfc.init({
  tell: (text, moods) => (state === 'think' || card || !running ? say(text) : notice(text, moods, true)),
  face: (name) => { if (state === 'idle' || state === 'listen') { face_.set(name); JefBody.play([name]); } },
});
JefSleep.boot();
