'use strict';
// "Ga maar slapen": Jef is really asleep. No speech recognition by Google, no replies, until "hey Jefke" or a tap. Kept across a reload.
// "Hey Jefke" is recognised on the phone itself (wekwoord/wake-worker.js). If that does not work here, the microphone stays off and only a tap wakes him.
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
  let ear = null, deaf = false;   // deaf: it does not work on this phone (until the next reload)
  const text = () => (ear && ear.live ? EAR : TAP);
  function earOff() {
    const e = ear; ear = null; if (!e) return;
    if (e.worker) e.worker.terminate();
    if (e.node) e.node.onaudioprocess = null;
    if (e.stream) e.stream.getTracks().forEach((t) => t.stop());
    if (e.ctx) e.ctx.close().catch(() => {});
  }
  function giveUp(why) { console.warn('wekwoord:', why); deaf = true; earOff(); if (on) say(text()); }
  function earOn() {
    if (!on || ear || deaf || document.visibilityState !== 'visible' || !window.Worker || !window.WebAssembly || !navigator.mediaDevices) return;
    const e = ear = { live: false };
    e.worker = new Worker('wekwoord/wake-worker.js?v=1');
    e.worker.onerror = (x) => { if (ear === e) giveUp(x.message); };
    e.worker.onmessage = ({ data }) => {
      if (ear !== e) return;
      if (data.ready) open(e).catch((x) => { if (ear === e) giveUp(x.message); });
      else if (data.wake) wake();
      else if (data.slow) giveUp('te traag');
      else if (data.error) giveUp(data.error);
    };
  }
  // The microphone opens only when the recogniser is ready, and never asks for permission by itself.
  async function open(e) {
    const p = await navigator.permissions.query({ name: 'microphone' });
    if (p.state !== 'granted') throw new Error('geen toestemming');
    const s = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: false, noiseSuppression: true, autoGainControl: true } });
    if (ear !== e) return s.getTracks().forEach((t) => t.stop());
    e.stream = s; e.ctx = new (window.AudioContext || window.webkitAudioContext)({ sampleRate: 16000 });
    await Promise.race([e.ctx.resume(), new Promise((f) => setTimeout(f, 1500))]);
    if (ear !== e) return;
    if (e.ctx.state !== 'running') throw new Error('geen geluid zonder tik');   // after a reload Chrome may want a tap first
    s.getAudioTracks()[0].addEventListener('ended', () => { if (ear === e) giveUp('microfoon weg'); });
    e.src = e.ctx.createMediaStreamSource(s); e.node = e.ctx.createScriptProcessor(4096, 1, 1);
    e.node.onaudioprocess = (x) => { const a = new Float32Array(x.inputBuffer.getChannelData(0)); e.worker.postMessage({ audio: a, at: Date.now() }, [a.buffer]); };
    e.src.connect(e.node); e.node.connect(e.ctx.destination);   // its output stays silent
    e.live = true; say(text());
  }
  document.addEventListener('visibilitychange', () => { if (document.visibilityState !== 'visible') { earOff(); if (on) say(text()); } else earOn(); });

  const keep = () => { try { if (on || going) localStorage.setItem(STORE, 'ja'); else localStorage.removeItem(STORE); } catch (_) {} };
  function micOff() { if (rec) { rec.onend = rec.onresult = null; rec.abort(); rec = null; } }
  function down() {
    clearTimeout(going); going = 0; on = true; keep(); micOff(); noticeId++; hush(); afterTalk = null;
    state = 'idle'; say(text()); JefBody.play(['slaperig']); setTimeout(earOn, 500);   // the other engine lets go of the microphone first
  }
  function hear(t) {
    if (!wants(t)) return false;
    if (card) cardStop('', null, true);
    cmdStop = true; JefUnlock.cancel(); if (answerYes) answerYes(false);
    going = setTimeout(down, 8000); keep();   // whatever happens to the voice, he goes to sleep
    afterTalk = down; notice('Oké, slaapwel.', ['slaperig'], true);
    return true;
  }
  function wake() {
    if (!on) return false;
    on = false; keep(); earOff(); shown = ''; paused = false; say('');
    if (!running) $('go').onclick(); else { state = 'idle'; notice('Ik ben weer wakker.', ['blij'], true); }
    return true;
  }
  function face(f) { f.look = null; f.talk = 0; if (f.name !== 'slaap') { f.set('slaperig'); f.name = 'slaap'; f.goal = { ...f.goal, eh: 0.05, lid: 0, tilt: 0 }; } }
  function note(t) { say(t); setTimeout(() => { if (on) say(text()); }, 5000); }
  function boot() { if (on) { $('start').hidden = true; say(text()); earOn(); } }
  return { hear, wants, wake, face, note, boot, get on() { return on; }, get listening() { return !!(ear && ear.live); } };
})();
