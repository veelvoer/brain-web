'use strict';
const $ = (id) => document.getElementById(id);
const cv = $('c'), g = cv.getContext('2d', { alpha: false });
let state = 'idle';                 // idle | listen | think | talk
let running = false, paused = false, face = null, faceAt = 0, rec = null;
const history = [];
const say = (t) => { $('txt').textContent = t; };   // for screen readers and the measuring screen; on the screen there is only his face
// What you must know goes over his face for a moment (ms 0: until something replaces it).
let warnTimer = 0;
const warn = (t, ms = 7000) => { clearTimeout(warnTimer); $('let').textContent = t; $('let').hidden = !t; if (t && ms) warnTimer = setTimeout(() => { $('let').hidden = true; }, ms); };
const fail = (t, ms) => { say(t); warn(t, ms); };
let mood = null, moodUntil = 0, idleNext = 4, analyser = null, levels = null, shown = 'idle';
const face_ = JefFace.create(cv, {
  eco: true,
  tick(f, t) {
    // Green eyes: he really hears you now. Warm eyes that wander: he is thinking.
    const s = state === 'listen' && !(rec && rec.live) ? 'open' : state;
    f.ink = JefSleep.on ? '' : s === 'listen' || JefStem.hearing ? '#7df0b2' : s === 'think' ? '#ffd3a6' : '';
    if (JefSleep.on) return JefSleep.face(f);
    // where to look: at you when the camera sees you
    f.look = state === 'think' ? { lx: Math.sin(t * 2.4) * 1.1, ly: -0.7 } : face && performance.now() - faceAt < 1200 ? { lx: face.x * 1.6, ly: face.y * 1.4 } : null;
    // mouth follows the loudness of the voice
    let level = 0;
    if (state === 'talk' || sources.size) {
      if (sources.size) { analyser.getByteTimeDomainData(levels); let sum = 0; for (const v of levels) sum += (v - 128) * (v - 128); level = Math.min(1, Math.sqrt(sum / levels.length) / 28); }
      else if (speechSynthesis.speaking) level = Math.abs(Math.sin(t * 11)) * 0.6;
    }
    f.talk = level || f.talk > 0.01 ? f.talk + (level - f.talk) * 0.6 : 0;
    if (s !== shown) {
      const was = shown; shown = s; JefLight.ears(s === 'listen');
      if (s === 'listen') JefBody.play(['luistert']); else if (state === 'think') JefBody.play(['denken']);
      if (s === 'listen') f.set('luistert'); else if (state === 'think') f.set('denken', 'nieuwsgierig'); else if (state === 'talk' && mood) { const faces = mood.filter((m) => !JefBody.names.includes(m)); f.set(faces[0] || 'blij', faces[1]); JefBody.play(mood); }
      if (state === 'idle') { if (was === 'listen' || was === 'open') f.set('neutraal'); moodUntil = t + 3; idleNext = t + 6; }
    }
    // little moods of its own while nothing happens
    if (state === 'idle' && t > moodUntil && t > idleNext) {
      const calm = ['neutraal', 'blij', 'nieuwsgierig', 'denken', 'knipoog', 'saai', 'verlegen', 'trots', 'ondeugend', 'cool', 'schattig', 'opgelucht'];
      const m = paused ? 'slaperig' : calm[Math.floor(Math.random() * calm.length)]; f.set(m); JefBody.play([m]); idleNext = t + 4 + Math.random() * 6;
    }
  },
});

// ---------- body: the lamp moves along, when connected ----------
setInterval(() => JefBody.step(!JefSleep.on && face && performance.now() - faceAt < 700 ? face : null), 120);
if (navigator.bluetooth) {
  JefBody.auto().catch(() => {});
  $('lampnu').onclick = () => {
    $('lampnu').textContent = 'Verbinden…';
    JefBody.connect().then(() => { $('lampnu').hidden = true; if (performance.now() < cardWanted) cardStart(cardActs); }, () => { $('lampnu').textContent = 'Niet gelukt, probeer opnieuw'; });
  };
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
    answerYes = (v) => { clearTimeout(timer); answerYes = null; warn(''); done(v); };
    answerYes.hears = hears;
    warn(question, 0); notice(question, ['serieus'], true);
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
  confirm: (q, ms) => { $('cmds').textContent = 'Zeg ja of nee'; $('cmdnee').textContent = 'Nee'; $('cmd').hidden = false; return confirm_(q, ms, plainYes).then((v) => { $('cmdnee').textContent = 'Stop'; $('cmd').hidden = true; return v; }); },   // only a question is on the screen
  show(cmd, why) { $('cmdt').textContent = cmd; $('cmdw').textContent = why; $('cmds').textContent = 'Naar je pc…'; $('cmdo').textContent = ''; $('cmdo').hidden = true; $('cmdnee').textContent = 'Stop'; $('cmdnee').hidden = false; $('cmd').hidden = true; },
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
  $('cmd').hidden = true;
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
    const s = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'user', width: 640, height: 480, frameRate: { ideal: 15 } }, audio: false });
    camStream = s; video.srcObject = s; await video.play().catch(() => {});
    s.getVideoTracks()[0].addEventListener('ended', () => { if (camStream !== s) return; camStream = null; JefCam.use(null); camAgain(); });
    JefCam.use(s);
    if (!tracking) { tracking = true; track().catch(() => { tracking = false; fail('De camera start niet, dus ik volg je niet.'); }); }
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
let followed = false;
async function followFace() {
  await camera();
  if (followed) return; followed = true;
  JefUnlock.create({
    button: $('gezicht'), video, seen: () => performance.now() - faceAt < 1500, free: () => !card && !JefSleep.on && (state === 'idle' || state === 'listen'),
    hold: (on) => { if (!card) JefBody.hold(on); }, tell: (text, moods) => (state === 'think' || card ? fail(text) : notice(text, moods, true)),
  });
}
async function track() {
  const bytes = new Int8Array(await (await fetch('facefinder')).arrayBuffer());
  const classify = pico.unpack_cascade(bytes);
  const c = document.createElement('canvas'), x = c.getContext('2d', { willReadFrequently: true });
  let gray = null;
  const memory = pico.instantiate_detection_memory(5);   // adds up the last frames: steadier, fewer misses
  const tick = () => {
    if (!camStream || !video.videoWidth) return void setTimeout(tick, 500);
    if (performance.now() - asked < 1500 || document.visibilityState !== 'visible') return void setTimeout(tick, 400);   // you just called: everything for the ears
    const vw = video.videoWidth || 4, vh = video.videoHeight || 3, W = Math.max(240, Math.round(180 * vw / vh)), H = Math.round(W * vh / vw);   // wide webcam picture: keep your face as large as before
    if (!gray || c.width !== W || c.height !== H) { c.width = W; c.height = H; gray = new Uint8Array(W * H); }
    x.drawImage(video, 0, 0, W, H);
    const rgba = x.getImageData(0, 0, W, H).data;
    for (let i = 0; i < W * H; i++) gray[i] = (2 * rgba[4 * i] + 7 * rgba[4 * i + 1] + rgba[4 * i + 2]) / 10 | 0;
    let dets = pico.run_cascade({ pixels: gray, nrows: H, ncols: W, ldim: W }, classify, { shiftfactor: 0.1, minsize: 40, maxsize: 400, scalefactor: 1.1 });
    dets = pico.cluster_detections(memory(dets), 0.2).filter((q) => q[3] > 40).sort((a, b) => b[2] - a[2]);
    // the camera image is not mirrored, so flip x: the eyes move towards where you are
    if (dets.length) { const [r, col] = dets[0]; face = { x: -(col / W - 0.5) * 2, y: (r / H - 0.5) * 2 }; faceAt = performance.now(); }
    // This is the heaviest thing on the page and the ear for "hey Jefke" needs the same processor: only as often as it is useful.
    const gone = performance.now() - faceAt > 5000;
    setTimeout(tick, JefSleep.on ? 1500 : state !== 'idle' && !JefBody.connected ? 1000 : JefUnlock.busy ? 600 : JefBody.connected ? (gone ? 400 : 160) : gone ? 900 : 450);
  };
  tick();
}

// ---------- listening: only after "hey Jefke" or a tap, for one request ----------
const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
const HEAR = 4000, CHAIN = 8;   // ms: nothing said after you called; how long you may reply without "hey Jefke"; most replies in a row (a television also talks)
// How long a silence means you are done (ms): short after a complete fixed request, long when the sentence is clearly not finished.
const OPEN = /(?:^|\s)(?:en|of|maar|want|de|een|mijn|met|naar|voor|van|om|te|als|omdat|zoek|speel|euh|euhm|uh|uhm|ehm)$/i;
const quiet = (t) => (OPEN.test(t) ? 1500 : JefLight.match(t) !== null || JefLink.match(t) || JefFast.sure(t) ? 350 : t.split(/\s+/).length < 3 ? 900 : 700);
let chat = false, chain = 0, follow = false, followEnd = 0, lastSaid = '';   // chat: he is answering you; follow: he waits for your reply
let turn = 0, asked = -1e9, ctl = null, byVoice = false, calledAt = 0, chime = false;   // byVoice: the wake word may have been a mistake; chime: still to beep
// turn: goes up when you interrupt; asked: when you called him
// Is there a reason to listen? You called, or he is waiting for you: yes or no, or stop while he is busy for you.
const wanted = () => performance.now() - asked < 12000 || !!answerYes || !!card || pcBusy;
function dropRec() { if (rec) { const r = rec; rec = null; clearTimeout(r.timer); clearTimeout(r.limit); r.onend = r.onresult = r.onerror = null; r.abort(); } }
function listen() {
  if (JefSleep.on || JefStem.busy || !SR || !running || paused || state !== 'idle' || rec) return;
  if (!wanted()) return rest();
  JefSleep.micClose();   // one at a time
  const r = rec = new SR(); r.lang = 'nl-BE'; r.interimResults = true;
  let heard = '', final = false, ended = false, longer = false; const replying = follow; let t0 = performance.now(), sure = 1;
  const over = () => { if (rec !== r) return; dropRec(); state = 'idle'; got(heard, sure); };
  // Only now the microphone of the recognition is open: beep, green eyes, and the clock for "nothing said" starts.
  const live = () => {
    if (r.live || rec !== r) return; r.live = true; t0 = performance.now();
    if (chime) { chime = false; beep(); JefSleep.opened(t0 - calledAt); }
    if (r.limit && !heard) { clearTimeout(r.limit); r.limit = setTimeout(none, follow ? Math.max(500, followEnd - t0) : HEAR); }
  };
  const none = () => { heard = ''; asked = -1e9; followEnd = 0; over(); };
  r.onaudiostart = live;
  r.onresult = (e) => {
    live(); const c = e.results.length ? e.results[e.results.length - 1][0].confidence : 0; if (c) sure = c;
    const all = Array.from(e.results), t = all.map((x) => x[0].transcript).join(' ').trim();
    ended = all.every((x) => x.isFinal !== false); final = ended && all.every((x) => x[0].confidence !== 0);   // Android calls half sentences final, with confidence 0
    if (replying && t && performance.now() - t0 < 1500 && echo(t)) return;   // the end of his own sentence
    if (final && t) { heard = t; if (!answerYes) return over(); }
    if (t === heard && !final) return;
    heard = t; if (t) { follow = false; say('Jij: ' + t); } clearTimeout(r.limit); clearTimeout(r.timer);
    if (!answerYes && !card) JefLight.preview(t);   // the lamp does not wait for the end of the sentence
    const f = !answerYes && JefFast.match(t); if (f && f.say) voice(f.say);   // already fetched while waiting for the end of the sentence
    // For a yes or no only the final text counts, never a half sentence.
    r.timer = setTimeout(() => { if (final || !answerYes) over(); else r.stop(); }, answerYes ? (final ? 0 : 1000) : r.still && !OPEN.test(t) ? 250 : quiet(t));
  };
  // The phone itself hears you start and stop: wait longer for the first words, shorter after the last.
  r.onspeechstart = () => { live(); r.still = false; if (performance.now() - t0 < 300) return;   // his own beep
    if (rec === r && r.limit && !longer && !heard) { longer = true; clearTimeout(r.limit); r.limit = setTimeout(none, 4000); } };
  r.onspeechend = () => { r.still = true; if (rec !== r || !heard || answerYes || OPEN.test(heard)) return; clearTimeout(r.timer); r.timer = setTimeout(over, 250); };
  r.onerror = (e) => {
    if (e.error === 'not-allowed' || e.error === 'service-not-allowed') { paused = true; fail('Microfoon geweigerd. Sta hem toe bij de site-instellingen en herlaad.', 0); }
    else if (e.error === 'network') { asked = -1e9; fail('Spraakherkenning heeft geen verbinding. Probeer het zo nog eens.'); }
  };
  r.onend = () => { if (answerYes && !ended) heard = ''; over(); };
  if (!answerYes && !card && !pcBusy) r.limit = setTimeout(none, follow ? Math.max(500, followEnd - performance.now()) + 1500 : 8000);   // when the phone never says that the microphone is open
  state = 'listen';
  try { r.start(); } catch (_) { dropRec(); state = 'idle'; setTimeout(listen, 250); }
}
// He is done answering: for a few seconds you can just go on talking. Silence closes it, and then only "hey Jefke" or a tap counts again.
function reply() {
  if (!running || paused || !SR || JefSleep.on || chain >= CHAIN) { chat = false; return void setTimeout(listen, 50); }
  asked = performance.now(); follow = true; followEnd = asked + JefInstel.follow(); listen();
}
const words = (t) => t.toLowerCase().replace(/[^\p{L}\p{N} ]/gu, ' ').split(/\s+/).filter(Boolean).join(' ');
const echo = (t) => / /.test(words(t)) && (' ' + words(lastSaid)).endsWith(' ' + words(t));
const THANKS = /^(?:(?:oké|oke|ok|super|goed|top|prima|merci|bedankt|dank je|dank je wel|dankjewel|dank u|nee|neen|hoor|jef|jefke)[ ,.!]*)+$/i;
const QUIET_ = /^(?:stop|stop maar|stil|wees stil|zwijg|hou op|hou je mond|laat maar|niets|genoeg|ok stop|oké stop)[ .!]*$/i;
// After the wake word he may hear a television or a talk between people: a loose little word or something hardly understood is not a request.
const NOISE = /^(?:ja|nee|neen|en|of|maar|dus|oh?|ah?|euh|euhm|uh|uhm|hm|mm|hmm|ok|oke|oké|zo|he|hé|hey|de|het|een|ik|je|wat|dat|die|is|van)[ .,!?]*$/i;
async function got(heard, sure = 1) {
  heard = heard.replace(/^\s*(?:h[eéè]y?|hee|hallo)?[ ,]*(?:jef|jeff|jefke|jeffke|jefken|chefke|sjefke)(?!\p{L})[ ,.!]*/iu, '') || (answerYes ? heard : '');
  const replied = chat;
  if (!heard || answerYes || card) JefLight.undo();
  if (heard && byVoice && !replied && !answerYes && !card && !pcBusy && JefLight.match(heard) === null && (NOISE.test(heard) || (sure > 0 && sure < 0.4))) { asked = -1e9; say(''); return rest(300); }
  if (!heard) {
    if (follow ? performance.now() > followEnd - 1200 : performance.now() - asked > 4000) asked = -1e9;
    if (wanted()) setTimeout(listen, 80); else { follow = chat = false; rest(300); }
    return;
  }
  asked = -1e9; follow = false;
  if (JefSleep.hear(heard)) return;
  if (!answerYes && !card && !pcBusy && JefStem.hear(heard)) return;
  const own = !answerYes && !card && local(heard);
  if (typeof own === 'string') heard = own;
  else if (own) { chat = false; return pcBusy ? void setTimeout(listen, 400) : rest(); }
  if (card) { if (wantsStop(heard)) return cardStop('Oké, ik stop ermee.', ['neutraal'], true); return void setTimeout(listen, 400); }   // busy with a card: only stop counts
  if (answerYes) { const v = answerYes.hears(heard); answerYes(v); if (v !== null) return void setTimeout(listen, 400); }
  else if (pcBusy && !cmdStop) { if (wantsStop(heard) || plainNo(heard)) { cmdStop = true; JefUnlock.cancel(); } return void setTimeout(listen, 400); }
  if (QUIET_.test(heard)) { chat = false; say('Oké.'); return rest(); }
  if (replied && !/\?\s*$/.test(lastSaid) && THANKS.test(heard)) { chat = false; face_.set('blij'); moodUntil = performance.now() / 1000 + 3; say(/dank|merci/i.test(heard) ? 'Graag gedaan.' : 'Oké.'); return rest(); }   // the end of a talk
  const mine = turn;
  for (let i = 0; pcBusy && i < 80; i++) await new Promise((f) => setTimeout(f, 100));   // the interrupted job is ending
  if (mine === turn && state === 'idle') { chain = replied ? chain + 1 : 0; chat = true; ask(heard); }
}
// What this page does by itself, without the brain: the lamp, the connect screen, turning the PC on. Also two at once: "doe de lamp aan en zet mijn pc aan".
const ORDER = /^(?:doe|zet|maak|open|start|speel|stop|pauzeer|sluit|vergrendel|ontgrendel|vertel|zeg|lees|zing|zoek|toon|laat|ga|geef|hoe|wat|wie|waar|wanneer|welke) \S/i;
function local(t) {
  const parts = t.split(/\s+en(?: dan)?\s+/i), mine = (p) => JefLight.match(p) !== null || !!JefLink.match(p);
  if (!parts.every(mine)) {
    // "doe de lamp uit en vergrendel mijn pc": the lamp here, the rest (-> text) goes on as if he only said that. Only when the rest is clearly a request of its own.
    const rest = parts.filter((p) => !mine(p)), own = parts.filter(mine), wake = own.some((p) => JefLight.match(p) === null && JefLink.match(p) === 'pc');
    if (!own.length || !rest.every((p) => JefFast.match(p) || ORDER.test(p))) { JefLight.undo(); return false; }
    for (const p of own) if (JefLight.match(p) !== null) JefLight.hear(p); else if (JefLink.match(p) !== 'pc') JefLink.hear(p);
    if (wake && !JefNet.online) { JefLink.wakePc(true); return true; }   // the rest has to wait for the PC; he asks for it again then
    return rest.join(' en ');
  }
  for (const p of parts) JefLight.hear(p) || JefLink.hear(p);
  return true;
}
// Nothing to do: only the ear on this phone is open.
let restTimer = 0;
function rest(ms = 4000) { clearTimeout(restTimer); restTimer = setTimeout(() => { if (running && !paused && !JefSleep.on && state === 'idle' && !wanted()) say(JefSleep.hint()); }, ms); }
// "Hey Jefke" or a tap. Whatever he was saying or about to do stops; a question that was still open counts as no.
function called(how) {
  JefSleep.micClose();   // first of all: an old Android gives the microphone to only one
  turn++; calledAt = performance.now(); chime = true; byVoice = how === 'stem'; face_.perk('luistert'); if (ctl) ctl.abort();   // big eyes: he heard you; the beep follows when you can talk
  if ($('gpaneel').hidden) JefUnlock.cancel();   // looking who you are is heavy work
  warn('');
  follow = chat = false;
  JefLight.undo(); JefSleep.stay(); afterTalk = null; noticeId++; hush(); dropRec(); JefVision.done();
  if (answerYes) answerYes(false);
  if (pcBusy) { cmdStop = true; JefUnlock.cancel(); }
  state = 'idle'; paused = false; asked = performance.now(); say('');
  listen(); setTimeout(warm, 600);
}
// Made beforehand, so it sounds at once: two short rising tones.
let pling = null;
function beep() {
  if (!actx || !JefInstel.beepOn()) return;
  try {
    if (!pling) {
      const n = actx.sampleRate; pling = actx.createBuffer(1, Math.round(n * 0.15), n); const d = pling.getChannelData(0);
      for (let i = 0; i < d.length; i++) { const t = i / n, two = t > 0.06, u = two ? t - 0.06 : t; d[i] = 0.2 * Math.sin(2 * Math.PI * (two ? 1175 : 784) * t) * Math.min(1, u / 0.004) * Math.exp(-u * (two ? 38 : 45)); }
    }
    if (actx.state !== 'running') actx.resume();
    const o = actx.createBufferSource(); o.buffer = pling; o.connect(actx.destination); o.start();
  } catch (_) {}
}

// ---------- talking ----------
let actx = null, gain = null;
addEventListener('jef-instellingen', () => { if (gain) gain.gain.value = JefInstel.volume(); });   // the volume slider works mid-sentence
const sources = new Set();   // sentences that are playing or planned
const api = (body, signal) => fetch('/api/robot', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'brain' }, body: JSON.stringify(body), signal });
const pcInfo = () => (JefNet.code ? { acties: JefNet.actions.map((a) => [a.id, a.label]), ...(JefNet.free ? { vrij: { term: JefNet.free.term, apps: JefNet.free.apps } } : {}) } : {});
// The server keeps the notes and the voice ready, so the first question is as fast as the next. No sound or text of yours is sent.
const warm = () => { api({ warm: true, ...pcInfo() }).catch(() => {}); };
setInterval(() => { if (running && !JefSleep.on && document.visibilityState === 'visible') warm(); }, 300000);
let talkId = 0, afterTalk = null;
function hush() {
  talkId++;   // whatever was still speaking no longer counts
  speechSynthesis.cancel();
  if (gain) { gain.gain.setTargetAtTime(0, actx.currentTime, 0.02); gain = null; }   // fades in a blink instead of a click
  for (const s of sources) { s.onended = null; try { s.stop(actx.currentTime + 0.1); } catch (_) {} }
  sources.clear();
}
// Without the silence that the voice puts before and after each sentence.
function edges(buf) {
  const d = buf.getChannelData(0), n = d.length; let a = 0, b = n - 1;
  while (a < n && Math.abs(d[a]) < 0.008) a += 16;
  while (b > a && Math.abs(d[b]) < 0.008) b -= 16;
  if (a >= b) return [0, buf.duration];
  const from = Math.max(0, a / buf.sampleRate - 0.03); return [from, Math.min(buf.duration, b / buf.sampleRate + 0.12) - from];
}
const pause_ = (ms) => new Promise((f) => setTimeout(f, ms));
const decode = (audio) => { const t = atob(audio), b = new Uint8Array(t.length); for (let i = 0; i < b.length; i++) b[i] = t.charCodeAt(i); return actx.decodeAudioData(b.buffer); };
// Sentences one after the other, each as soon as it is there. The next one is planned on the clock of the sound itself, so there is no gap.
// Plays the server's voice; without it the phone's own voice.
function talker() {
  hush(); const id = talkId; let last = Promise.resolve(), endAt = 0, out = null;
  if (actx) {
    if (!analyser) { analyser = actx.createAnalyser(); analyser.fftSize = 256; levels = new Uint8Array(256); analyser.connect(actx.destination); }
    out = gain = actx.createGain(); out.gain.value = JefInstel.volume(); out.connect(analyser);
  }
  const played = () => (actx && endAt > actx.currentTime ? pause_((endAt - actx.currentTime + Math.min(0.25, actx.outputLatency || 0)) * 1000) : null);
  async function one(text, audio, buf, filler) {
    if (id !== talkId) return;
    let why = audio ? (actx ? '' : 'geen audio-uitgang') : 'geen geluid van de server';
    if (buf) try {
      const b = await buf; if (actx.state !== 'running') await Promise.race([actx.resume(), pause_(1500)]);
      if (id !== talkId) return;
      const [from, len] = edges(b), s = actx.createBufferSource(), at = Math.max(actx.currentTime + 0.005, endAt), wait = at - actx.currentTime;
      s.buffer = b; s.connect(out); s.onended = () => sources.delete(s); s.start(at, from, len); sources.add(s); endAt = at + len;
      const begin = () => { if (id === talkId) { state = 'talk'; lastSaid = text; say(text); } };
      if (filler) return;
      if (wait < 0.03) begin(); else setTimeout(begin, wait * 1000);
      return;
    } catch (e) { why = 'afspelen mislukt: ' + e.name; }
    if (filler) return;
    await played();
    if (id !== talkId) return;
    state = 'talk'; lastSaid = text; say(text + ' (gsm-stem: ' + why + ')'); warn('Gsm-stem: ' + why, 3000);   // never switch voices silently
    await new Promise((done) => {
      const t = setTimeout(done, 4000 + text.length * 110), u = new SpeechSynthesisUtterance(text);   // some phones never fire "end"
      u.lang = 'nl-BE'; u.volume = JefInstel.volume(); u.onend = u.onerror = () => { clearTimeout(t); done(); }; speechSynthesis.speak(u);
    });
  }
  return {
    add(text, audio, filler) {
      const buf = audio && actx ? decode(audio) : null; if (buf) buf.catch(() => {});
      last = last.then(() => one(text, audio, buf, filler));
    },
    end() { last = last.then(played).then(() => { if (id !== talkId) return; state = 'idle'; talked(); }); },
  };
}
// Thinking takes a moment: a small word, like people do. Fetched beforehand; without it he just keeps looking up.
const HM = ['Even kijken.', 'Momentje.', 'Eens denken.', 'Even nadenken.'], hm = new Map(); let hmAt = 0;
const filler = (v) => { for (let i = 0; i < HM.length; i++) { const t = HM[hmAt++ % HM.length]; if (hm.has(t)) return v.add(t, hm.get(t), true); } };
function speak(text, audio) {
  if (JefSleep.on) { state = 'idle'; return; }
  const v = talker(); say(text); state = 'talk'; v.add(text, audio); v.end();
}
function talked() { const f = afterTalk; afterTalk = null; if (f) f(); else if (chat && !answerYes && !card && !pcBusy) reply(); else setTimeout(listen, 50); }
const voices = new Map();   // fixed sentences are fetched once
function voice(text) {
  if (!voices.has(text)) voices.set(text, api({ say: text }).then((r) => r.json()).then((j) => j.audio || null).catch(() => null).then((a) => { if (!a) voices.delete(text); return a; }));
  return voices.get(text);
}
// What he says most after a fixed request, fetched beforehand one by one.
async function fixedVoices() {
  for (const t of HM) { const a = await voice(t); if (a) hm.set(t, a); }
  for (const t of ['Oké, ik doe het niet.', 'Oké, gestopt.', ...JefNet.actions.filter((a) => a.flags === '').map((a) => `Gelukt: ${a.label}.`)].slice(0, 16)) { if (state !== 'think') await voice(t); }
}
async function greet(text) { speak(text, await voice(text)); }
// He speaks up by himself (news from the lamp); newer news replaces older.
let noticeId = 0;
async function notice(text, moods, aside, ready) {
  if (JefSleep.on) return JefSleep.note(text);
  if (JefStem.busy) return warn(text);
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
  const mine = turn, said = []; let slow = 0; ctl = new AbortController();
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
    let voice_ = null;
    slow = setTimeout(() => { if (mine === turn && state === 'think' && !voice_) { voice_ = talker(); filler(voice_); } }, 1000);
    const r = await api({ text, stroom: true, ...(beeld ? { beeld } : {}), ...body }, ctl.signal);
    if (r.status === 401) { state = 'idle'; paused = true; JefAuto.logout(); fail('Eerst inloggen: ', 0); const a = document.createElement('a'); a.href = '/'; a.textContent = 'open je brain'; $('let').append(a); return; }
    let j = null, spoke = false;
    if (/event-stream/.test(r.headers.get('Content-Type') || '')) {
      await lines(r, (o) => {
        if (mine !== turn || JefSleep.on) return;
        if (o.klaar) { j = o.klaar; return; }
        clearTimeout(slow); voice_ = voice_ || talker();
        if (!spoke) { spoke = true; mood = o.mood && o.mood.length ? o.mood : ['blij']; }
        said.push(o.zin); voice_.add(o.zin, o.audio);
      });
      if (mine === turn && (!j || j.error)) j = { answer: (j && j.error) || 'De verbinding viel weg.', mood: ['verward'] };
    } else j = await r.json();
    if (mine !== turn) return;
    if (!r.ok) return speak(j.error || 'Er ging iets mis.');
    if (beeld) { history.push({ me: true, t: text }, { me: false, t: `(Camerabeeld, alleen gegevens: ${j.answer})` }); mood = j.mood; return void speak(j.answer, j.audio); }   // what he saw never starts anything
    const finish = (then) => { clearTimeout(slow); if (voice_) { const left = !spoke || j.rest === undefined ? j.answer : j.rest; if (!spoke) mood = j.mood && j.mood.length ? j.mood : ['blij']; afterTalk = then; if (left) voice_.add(left, j.audio); voice_.end(); } else { mood = j.mood && j.mood.length ? j.mood : ['blij']; afterTalk = then; speak(j.answer, j.audio); } };
    const pc = j.nfc || !Array.isArray(j.pc) ? [] : j.pc, acts = Array.isArray(j.kaart) && j.kaart.length ? j.kaart : ['toggle'];
    const cmd = !j.nfc && !pc.length && typeof j.cmd === 'string' && j.cmd ? j.cmd : '';
    if (cmd) { const go = () => pcDo([], () => cmdDo(j, text, body)); clearTimeout(slow); if (!voice_) return void go(); afterTalk = go; return voice_.end(); }   // the page signs, the PC decides what may run without asking
    history.push({ me: true, t: text }, { me: false, t: (j.nfc ? `[enthousiast] [nfc-maak:${acts.join('+')}] ` : pc.length ? '[blij] ' + pc.map((id) => `[pc:${id}] `).join('') : '') + j.answer });   // keep the tag, or he forgets it the next time
    let then = null;
    if (j.nfc) then = () => cardStart(acts);   // first finish the sentence
    else if (pc.length) { const job = actions(pc); then = () => pcDo(pc, job); }
    finish(then);
  } catch (_) { if (mine === turn) speak('Ik kan de server niet bereiken.'); }
  finally { clearTimeout(slow); if (mine === turn) JefVision.done(); else if (said.length) history.push({ me: true, t: text }, { me: false, t: said.join(' ') + ' (onderbroken)' }); }
}

// What you rarely need sits behind one button.
// Hold his face to open it; it goes away by itself.
let menuTimer = 0;
const menu = (open) => { clearTimeout(menuTimer); $('menu').hidden = !open; if (open) menuTimer = setTimeout(() => menu(false), 8000); };
for (const id of ['lichtknop', 'verbind', 'gezicht', 'nfc', 'pc', 'stem', 'meten', 'instelknop']) $(id).addEventListener('click', () => menu(false));
$('lichtknop').onclick = () => JefLight.act(JefLight.on ? 'uit' : 'aan');
$('meten').onclick = () => JefSleep.measure();
$('cam').addEventListener('click', () => menu(true));   // you see it switch
addEventListener('keydown', (e) => { if (e.key === 'm' && !/INPUT|SELECT/.test(e.target.tagName)) menu($('menu').hidden); });
const camOn = () => { $('camaan').hidden = !$('cam').classList.contains('on'); }; new MutationObserver(camOn).observe($('cam'), { attributes: true }); camOn();

// Real full screen needs a tap, so it happens on Start (and again on the next tap if you left it).
function fullscreen() {
  const el = document.documentElement;
  if (!el.requestFullscreen || document.fullscreenElement) return false;
  el.requestFullscreen({ navigationUI: 'hide' }).catch(() => {});
  return true;
}
// A tap, or by himself (auto.js). quiet: he restarted himself, so no "hallo".
function begin(quiet = false) {
  if (running) return;
  running = true;
  JefNfc.start();
  if (navigator.bluetooth && !JefBody.connected) JefBody.auto().catch(() => {});
  fullscreen();
  const AC = window.AudioContext || window.webkitAudioContext; if (AC) { actx = actx || new AC(); actx.resume(); }   // must happen on the tap
  $('start').hidden = true;
  JefNet.awake();
  start(quiet);
}
$('go').onclick = () => begin();
// Ask for camera and microphone up front, so the phone shows both questions before anything else happens.
async function start(quiet) {
  const md = navigator.mediaDevices;
  if (!md || !md.getUserMedia) { paused = true; return fail('Deze browser geeft geen toegang tot camera en microfoon. Open de link in Chrome.', 0); }
  const ask1 = (c) => md.getUserMedia(c).then((s) => { s.getTracks().forEach((t) => t.stop()); return true; }, () => false);
  say('Sta camera en microfoon toe…');
  const mic = await ask1({ audio: true });
  say('');
  followFace().catch(() => fail('De camera start niet, dus ik volg je niet.'));   // opened once, and he does not wait for it
  if (!mic) { paused = true; return fail('Microfoon geblokkeerd. Tik op het slotje naast het adres, zet Microfoon en Camera op Toestaan en herlaad.', 0); }
  warm(); setTimeout(fixedVoices, 4000);
  if (!quiet || !SR) greet(SR ? 'Hallo!' : 'Hallo! Deze browser verstaat geen spraak. Open mij in Chrome.');
}
cv.addEventListener('click', () => {
  if (!$('menu').hidden) return menu(false);
  if (JefStem.stop()) return;
  if (JefSleep.wake()) return void fullscreen();
  if (!running) return;
  fullscreen();
  if (state !== 'listen' || follow) return called();   // also stops him in the middle of a sentence
  // a tap while he listens: never mind
  turn++; chime = false; asked = -1e9; JefLight.undo(); chat = false; dropRec(); state = 'idle';
  if (answerYes) answerYes(false);
  if (pcBusy) { cmdStop = true; JefUnlock.cancel(); }
  if (card) cardStop('', null, true);
  say('Oké.'); rest();
});

JefNfc.init({
  tell: (text, moods) => (state === 'think' || card || !running ? fail(text) : notice(text, moods, true)),
  face: (name) => { if (state === 'idle' || state === 'listen') { face_.set(name); JefBody.play([name]); } },
});
JefLight.boot();
JefSleep.boot();
addEventListener('load', () => JefAuto.boot());
