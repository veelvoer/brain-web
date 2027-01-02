'use strict';
// "Ga maar slapen": Jef is really asleep. No speech recognition by Google, no replies, until "hey Jefke" or a tap. Kept across a reload.
// Awake, he also reacts only after "hey Jefke" or a tap (robot.js); this file owns the ear for both.
// "Hey Jefke" is recognised on the phone itself by a very light detector (wekwoord/jefke-worker.js); ?wake=vosk takes the old heavy one (wake-worker.js) instead, never both. If that does not work here, the microphone stays off and only a tap wakes him.
window.JefSleep = (() => {
  const STORE = 'jef-slaapt', TAP = 'Ik slaap, mijn microfoon is uit. Tik om me wakker te maken.', EAR = 'Ik slaap. Zeg \u201chey Jefke\u201d of tik om me wakker te maken. Ik luister alleen op deze gsm zelf.';
  const NAME = '(?:jef|jeff|jefke|jeffke|jefken|sjef|sjefke|chef|chefke|jetske|efkes)';
  const FILL = new RegExp(`^(?:${NAME}|hey|he|hallo|zeg|oke|ok|nu|maar|even|eventjes|eens|hoor|dan|ja|lekker|gerust|alsjeblieft|alstublieft|bedankt|merci)$`);
  const DO = '(?:slapen|weggaan|stoppen met (?:mee)?luisteren)';
  const P = `(?:(?:stop|hou op) met (?:mee)?luisteren|(?:luister niet|niet) meer(?: luisteren)?|ga weg|ga(?: jij)? slapen|ga (?:naar bed|in slaap|in slaapstand)|slaapwel|slaap wel|slaap|welterusten|wel te rusten|goeienacht|goedenacht|(?:je|jij|ge|gij) (?:mag|moogt|moet|kan|kunt) (?:gaan )?${DO}|ik wil dat (?:je|jij) (?:gaat slapen|weggaat|stopt met luisteren))`;
  const RE = new RegExp(`^${P}(?: ${P})*(?: tot (?:morgen|straks|later))?$`);
  const clean = (t) => t.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9\s]/g, ' ').split(/\s+/).filter((w) => w && !FILL.test(w)).join(' ');
  const wants = (t) => clean(t) !== 'niet meer' && RE.test(clean(t));
  let on = false; try { on = localStorage.getItem(STORE) === 'ja'; } catch (_) {}
  let going = 0;

  // ---------- the ear: microphone -> worker on this phone, nothing else ----------
  // Open while he waits for "hey Jefke", and while he thinks or talks (then with echo cancellation, so that you can interrupt him).
  // Never open together with the speech recognition of the browser.
  const VOSK = new URLSearchParams(location.search).get('wake') === 'vosk';
  let worker = null, ready = false, ctx = null, tap = null, ear = null, dead = false, again = 0, tapFirst = false, direct = !VOSK && !!window.MediaStreamTrackProcessor;   // direct: microphone straight to the worker; dead: it does not work on this phone (until the next reload)
  // Settings (localStorage, set on the settings screen): sensitivity 0..100 (50 = tested), wake word on/off.
  const sensitivity = () => { try { const v = +localStorage.getItem('jef-gevoelig'); return Number.isFinite(v) && localStorage.getItem('jef-gevoelig') !== null ? v : 50; } catch (_) { return 50; } };
  const wakeOn = () => { try { return localStorage.getItem('jef-wekwoord') !== 'uit'; } catch (_) { return true; } };
  const live = () => !!(ear && ear.live);
  const text = () => (live() ? EAR : TAP), hint = () => (live() ? 'Zeg \u201chey Jefke\u201d.' : 'Tik om met me te praten.');
  function micClose() {
    const e = ear; ear = null; if (!e) return;
    if (e.node) { if (e.node.port) e.node.port.postMessage({ stop: true }); else e.node.onaudioprocess = null; e.node.disconnect(); e.src.disconnect(); }
    if (e.stream) e.stream.getTracks().forEach((t) => t.stop());
  }
  let wait = 30000, told = false;   // he tries again by himself, less and less often
  function giveUp(why) { console.warn('wekwoord:', why); info.why = why; dead = true; micClose(); if (worker) worker.terminate(); worker = null; if (on) say(text()); if (!told) warn('Ik hoor \u201chey Jefke\u201d nu niet. Tik op mijn gezicht.'); told = true;
    setTimeout(() => { dead = ready = false; start(); }, wait); wait = Math.min(wait * 2, 1800000); }
  function start() {
    if (worker || dead) return;
    if (!window.Worker || (VOSK && !window.WebAssembly) || !navigator.mediaDevices) { dead = true; return; }
    worker = new Worker(VOSK ? 'wekwoord/wake-worker.js?v=3' : 'wekwoord/jefke-worker.js?v=5'); worker.postMessage({ sens: sensitivity() });
    worker.onerror = (x) => giveUp(x.message);
    worker.onmessage = ({ data }) => {
      if (data.ready) ready = true;
      else if (data.leer || data.stem !== undefined) JefStem.got(data);
      else if (data.mic) { console.warn('wekwoord:', data.mic); direct = false; micClose(); }   // the direct way does not work here: over the AudioContext
      else if (data.wake) { info.last = data.score; info.at = Date.now(); info.count++; if (live()) { if (on) wake(); else called('stem'); } }
      else if (data.stat) { Object.assign(info, data.stat); info.best = Math.max(data.stat.top, info.best * 0.9); draw(); }
      else if (data.slow) giveUp('te traag');
      else if (data.error) giveUp(data.error);
    };
  }
  // '' | 'stil' (he is quiet) | 'praat' (his own voice may be in the room)
  function mode() {
    if (document.visibilityState !== 'visible') return '';
    if (JefStem.busy) return 'stil';   // the same microphone settings as when he waits for you
    if (on) return 'stil';
    if (!running || paused || rec) return '';
    if (state === 'talk' || state === 'think') return /jef/i.test(state === 'talk' ? $('txt').textContent : '') ? '' : 'praat';   // not when he says his own name
    return state === 'idle' && !wanted() ? 'stil' : '';
  }
  function tune() {
    const m = wakeOn() ? mode() : ''; if (m) start();
    if (ear && ear.mode !== m) micClose();
    if (m && !ear && ready && !tapFirst && performance.now() > again) {
      const e = ear = { mode: m, live: false };
      open(e).catch((x) => { if (ear !== e) return; console.warn('wekwoord:', x.message); micClose(); again = performance.now() + 3000; if (on) say(text()); });
    }
  }
  if (!VOSK) start();   // 90 KB: ready before you need it
  setInterval(tune, 100);
  document.addEventListener('click', () => { tapFirst = false; again = 0; }, true);
  // Never asks for permission by itself.
  async function open(e) {
    const p = await navigator.permissions.query({ name: 'microphone' });
    if (p.state !== 'granted') throw new Error('geen toestemming');
    const s = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: e.mode === 'praat', noiseSuppression: false, autoGainControl: false } });
    if (ear !== e) return s.getTracks().forEach((t) => t.stop());
    e.stream = s; const track = s.getAudioTracks()[0];
    track.addEventListener('ended', () => { if (ear === e) { micClose(); again = performance.now() + 3000; } });
    if (direct) try {   // every piece of sound arrives, however busy the page is, and no tap is needed after a reload
      const r = new MediaStreamTrackProcessor({ track, maxBufferSize: 100 }).readable;
      worker.postMessage({ fresh: true, strict: e.mode === 'praat' }); worker.postMessage({ stream: r }, [r]);
      e.live = true; if (on) say(text()); return;
    } catch (x) { console.warn('wekwoord:', x.message); direct = false; }
    ctx = ctx || new (window.AudioContext || window.webkitAudioContext)({ sampleRate: 16000 });
    await Promise.race([ctx.resume(), new Promise((f) => setTimeout(f, 1500))]);
    if (ear !== e) return;
    if (ctx.state !== 'running') { tapFirst = true; throw new Error('geen geluid zonder tik'); }   // after a reload Chrome may want a tap first
    if (ctx.audioWorklet && !tap) await (tap = ctx.audioWorklet.addModule('wekwoord/ear-tap.js?v=2').then(() => true, () => false));
    const own = await tap; if (ear !== e) return;
    worker.postMessage({ fresh: true, strict: e.mode === 'praat' });
    e.src = ctx.createMediaStreamSource(s);
    if (own) {   // from the sound thread straight to the worker, past the busy page
      e.node = new AudioWorkletNode(ctx, 'ear-tap', { processorOptions: { size: VOSK ? 2048 : 640 } }); const c = new MessageChannel();
      worker.postMessage({ port: c.port1 }, [c.port1]); e.node.port.postMessage({ port: c.port2 }, [c.port2]);
    } else {
      e.node = ctx.createScriptProcessor(VOSK ? 2048 : 1024, 1, 1);
      e.node.onaudioprocess = (x) => { const a = new Float32Array(x.inputBuffer.getChannelData(0)); if (worker) worker.postMessage({ audio: a, at: Date.now() }, [a.buffer]); };
    }
    e.src.connect(e.node); e.node.connect(ctx.destination);   // its output stays silent
    e.live = true; if (on) say(text());
  }

  // the settings screen changed something: take it over at once
  addEventListener('jef-instellingen', () => { if (worker) worker.postMessage({ sens: sensitivity() }); if (wakeOn()) { if (ready || !worker) start(); } else micClose(); tune(); });

  // ---------- measuring screen, from the menu; hold the face for the menu ----------
  const info = { rtf: 0, top: 0, best: 0, level: 0, lag: 0, lost: 0, last: 0, at: 0, count: 0, why: '', open: 0 };
  let panel = null, lines = null, hold = 0, held = false;
  function draw() {
    if (!panel) return;
    const pc = (v) => Math.round(v * 100) + '%';
    lines.textContent = ['Wekwoord: ' + (VOSK ? 'Vosk (zwaar)' : 'licht'), 'Oor: ' + (dead ? 'werkt niet (' + info.why + ')' : live() ? 'luistert' + (ear.mode === 'praat' ? ' terwijl ik praat' : '') : ready ? 'staat nu uit' : 'laadt'),
      'Rekentijd: ' + pc(info.rtf) + ' (boven 100% kan deze gsm niet volgen)', 'Achterstand: ' + (info.lag / 1000).toFixed(1) + ' s', 'Gemist geluid: ' + pc(info.lost) + (direct ? '' : ' (oude weg)'), 'Geluid: ' + pc(info.level), 'Jouw stem: ' + (JefStem.known ? 'geleerd' : 'nog niet geleerd'), 'Lijkt op \u201chey Jefke\u201d: ' + pc(info.best),
      'Laatst gehoord: ' + (info.count ? new Date(info.at).toLocaleTimeString('nl-BE') + ' (' + pc(info.last) + '), ' + info.count + ' keer' : 'nog niet'), 'Daarna kon je spreken na: ' + (info.open ? (info.open / 1000).toFixed(1) + ' s' : 'nog niet gemeten')].join('\n');
  }
  function measure() {
    if (panel) { panel.remove(); panel = null; return; }
    panel = document.createElement('div'); lines = document.createElement('p');
    Object.assign(panel.style, { position: 'fixed', left: '12px', top: '12px', zIndex: 50, padding: '12px', borderRadius: '12px', background: '#111d', color: '#fff', font: '15px/1.5 system-ui, sans-serif', maxWidth: 'calc(100vw - 24px)', boxSizing: 'border-box' });
    Object.assign(lines.style, { whiteSpace: 'pre-line', margin: '0 0 8px' }); panel.append(lines);
    const x = document.createElement('button'); x.textContent = 'Sluit'; Object.assign(x.style, { position: 'static', margin: 0, padding: '10px', font: 'inherit', borderRadius: '8px', border: '1px solid #888', background: '#333', color: '#fff' }); x.onclick = measure; panel.append(x);
    document.body.append(panel); draw();
  }
  const face_ = document.getElementById('c'), let_go = () => clearTimeout(hold);
  let hx = 0, hy = 0;
  face_.addEventListener('pointerdown', (x) => { held = false; hx = x.clientX; hy = x.clientY; clearTimeout(hold); hold = setTimeout(() => { held = true; menu(true); }, 600); });
  face_.addEventListener('pointermove', (x) => { if (Math.hypot(x.clientX - hx, x.clientY - hy) > 20) let_go(); });
  for (const n of ['pointerup', 'pointercancel', 'pointerleave']) face_.addEventListener(n, let_go);
  face_.addEventListener('contextmenu', (x) => x.preventDefault());
  document.addEventListener('click', (x) => { if (held && x.target === face_) { x.stopImmediatePropagation(); x.preventDefault(); } held = false; }, true);   // holding is not a tap

  const keep = () => { try { if (on || going) localStorage.setItem(STORE, 'ja'); else localStorage.removeItem(STORE); } catch (_) {} };
  function down() {
    clearTimeout(going); going = 0; on = true; keep(); dropRec(); noticeId++; hush(); afterTalk = null;
    state = 'idle'; say(text()); JefBody.play(['slaperig']);
  }
  function hear(t) {
    if (!wants(t)) return false;
    JefLight.act('uit');   // good night
    if (card) cardStop('', null, true);
    cmdStop = true; JefUnlock.cancel(); if (answerYes) answerYes(false);
    going = setTimeout(down, 8000); keep();   // whatever happens to the voice, he goes to sleep
    afterTalk = down; notice('Oké, slaapwel.', ['slaperig'], true);
    return true;
  }
  function wake() {
    if (!on) return false;
    on = false; keep(); micClose(); shown = ''; paused = false; say('');
    if (!running) begin(); else called();
    return true;
  }
  function face(f) { f.look = null; f.talk = 0; if (f.name !== 'slaap') { f.set('slaperig'); f.name = 'slaap'; f.goal = { ...f.goal, eh: 0.05, lid: 0, tilt: 0 }; } }
  function note(t) { say(t); warn(t); setTimeout(() => { if (on) say(text()); }, 5000); }
  function stay() { clearTimeout(going); going = 0; keep(); }   // called back before he slept
  function boot() { if (on) { $('start').hidden = true; say(text()); } }   // his sleeping face says enough
  return { measure, send(m) { if (worker) worker.postMessage(m); }, get works() { return !VOSK && !dead && ready; }, opened(ms) { info.open = ms; draw(); }, hear, wants, wake, face, note, boot, stay, hint, micClose, get on() { return on; }, get listening() { return live(); }, get ear() { return ear && ear.live ? ear.mode : ''; } };
})();

