'use strict';
// Jefke as an Android app. The WebView of Android misses things Chrome has (speech recognition, the phone's own voice, permissions, NFC); the app offers them over one
// message channel (window.JefApp, only there for this origin) and this file gives them the same shape as in Chrome, so the rest of the page needs to know nothing.
// In a normal browser nothing happens here and JefNative is null. Loaded before everything else.
//   JefNative.wake()    -> 'ok' | 'adres' | 'wifi' | 'fout': the phone itself sends the signal that turns the PC on
//   JefNative.address() -> asks for the network address of the PC; it stays in the app
//   JefNative.light(on) -> the screen at full brightness, or back to what it was
//   JefNative.state()   -> { mic, cam, nfc, adres, wifi }     JefNative.settings() -> the permissions of the app
window.JefNative = (() => {
  const port = window.JefApp; if (!port || typeof port.postMessage !== 'function') return null;
  const waiting = new Map(), on = {}; let n = 0;
  port.onmessage = (e) => { const m = JSON.parse(e.data); if (m.e) { if (on[m.e]) on[m.e](m); return; } const f = waiting.get(m.id); if (f) { waiting.delete(m.id); f(m); } };
  const send = (t, more) => port.postMessage(JSON.stringify({ t, ...more }));
  const ask = (t, more, ms) => new Promise((done) => { const id = ++n; waiting.set(id, done); if (ms) setTimeout(() => { if (waiting.delete(id)) done({}); }, ms); send(t, { id, ...more }); });
  ask('hallo');   // whatever the previous page had open is closed
  const state = () => ask('staat', {}, 3000);
  const put = (o, name, value) => Object.defineProperty(o, name, { value, configurable: true, writable: true });

  // ---------- speech recognition: Android's own, one request at a time ----------
  const listening = new Map(), opening = new Set(); let last = 0;   // opening: the page is just opening its own microphone
  on.spraak = (m) => {
    const r = listening.get(m.s); if (!r) return;
    if (m.type === 'end') listening.delete(m.s);
    const e = new Event(m.type);
    if (m.type === 'error') { e.error = m.error; e.message = ''; }
    if (m.type === 'result') { const one = [{ transcript: m.tekst, confidence: m.zeker }]; one.isFinal = m.klaar; e.results = [one]; e.resultIndex = 0; }
    r.dispatchEvent(e);
  };
  class Recognition extends EventTarget {
    constructor() { super(); this.lang = 'nl-BE'; this.interimResults = this.continuous = false; this.maxAlternatives = 1; this.id = 0; }
    get busy() { return listening.get(this.id) === this; }
    start() { if (this.busy) throw new DOMException('recognition has already started', 'InvalidStateError'); 
      const s = this.id = ++last; listening.set(s, this); const go = () => { if (listening.get(s) === this) send('spraak', { s, lang: this.lang || 'nl-BE' }); };
      if (opening.size) Promise.race([Promise.allSettled([...opening]), new Promise((f) => setTimeout(f, 1500))]).then(go); else go();
    }
    stop() { if (this.busy) send('spraakstop', { s: this.id }); }
    abort() { if (!this.busy) return; listening.delete(this.id); send('spraakweg', { s: this.id }); queueMicrotask(() => { const e = new Event('error'); e.error = 'aborted'; this.dispatchEvent(e); this.dispatchEvent(new Event('end')); }); }
  }
  const handlers = (proto, names) => { for (const name of names) { const key = Symbol(name); Object.defineProperty(proto, 'on' + name, { get() { return (this[key] && this[key].f) || null; }, set(f) { if (this[key]) this.removeEventListener(name, this[key]); this[key] = null; if (typeof f === 'function') { const g = (e) => f.call(this, e); g.f = f; this[key] = g; this.addEventListener(name, g); } } }); } };
  handlers(Recognition.prototype, ['audiostart', 'speechstart', 'speechend', 'result', 'error', 'end']);
  put(window, 'SpeechRecognition', Recognition); put(window, 'webkitSpeechRecognition', Recognition);

  // ---------- the phone's own voice ----------
  if (!window.speechSynthesis) {
    const speaking = new Map(); let u = 0;
    on.praat = (m) => { const x = speaking.get(m.s); if (!x) return; speaking.delete(m.s); const f = m.ok ? x.onend : x.onerror; if (f) f.call(x, new Event(m.ok ? 'end' : 'error')); };
    put(window, 'SpeechSynthesisUtterance', class { constructor(text = '') { this.text = text; this.lang = 'nl-BE'; this.onend = this.onerror = null; } });
    put(window, 'speechSynthesis', {
      speak(x) { const s = ++u; speaking.set(s, x); send('praat', { s, tekst: String(x.text), lang: x.lang || 'nl-BE' }); },
      cancel() { if (!speaking.size) return; const old = [...speaking.values()]; speaking.clear(); send('zwijg'); for (const x of old) if (x.onerror) queueMicrotask(() => x.onerror(new Event('error'))); },
      get speaking() { return speaking.size > 0; }, getVoices: () => [],
    });
  }

  // ---------- permissions, microphone ----------
  const ask_ = navigator.permissions && navigator.permissions.query.bind(navigator.permissions);
  const query = async (d) => {
    const key = { microphone: 'mic', camera: 'cam' }[d && d.name];
    if (d && d.name === 'nfc') return { state: 'granted' };   // an app needs no question for cards
    if (key) return { state: (await state())[key] || 'prompt' };
    if (ask_) return ask_(d); throw new TypeError('unknown permission');
  };
  if (navigator.permissions) put(navigator.permissions, 'query', query); else put(navigator, 'permissions', { query });
  // An old Android gives the microphone to one at a time: wait until the speech recognition really let go.
  const md = navigator.mediaDevices;
  if (md && md.getUserMedia) { const open = md.getUserMedia.bind(md); put(md, 'getUserMedia', async (c) => { 
    if (!c || !c.audio) return open(c);
    await ask('micvrij', {}, 1500); if (listening.size) throw new DOMException('speech recognition has the microphone', 'NotReadableError');
    const p = open(c); opening.add(p); try { return await p; } finally { opening.delete(p); }
  }); }
  put(Element.prototype, 'requestFullscreen', () => Promise.resolve());   // the app already is full screen

  // ---------- cards ----------
  if (/JefkeApp\/\d+ \(nfc\)/.test(navigator.userAgent)) {
    let reader = null;
    on.kaart = (m) => {
      if (!reader) return; const e = new Event('reading'), enc = new TextEncoder(); e.serialNumber = m.nr;
      e.message = { records: m.teksten.map((t) => ({ recordType: 'text', encoding: 'utf-8', data: new DataView(enc.encode(t).buffer) })) }; reader.dispatchEvent(e);
    };
    class Reader extends EventTarget {
      async scan({ signal } = {}) {
        if (signal && signal.aborted) throw new DOMException('aborted', 'AbortError');
        const a = await ask('nfc', { aan: true }, 3000); if (!a.ok) throw new DOMException('NFC is off', 'NotReadableError');
        if (signal && signal.aborted) { if (!reader) send('nfc', { aan: false }); throw new DOMException('aborted', 'AbortError'); }
        reader = this; if (signal) signal.addEventListener('abort', () => { if (reader === this) { reader = null; send('nfc', { aan: false }); } });
      }
    }
    handlers(Reader.prototype, ['reading', 'readingerror']); put(window, 'NDEFReader', Reader);
  }

  let lit = false;
  return {
    state, wake: async () => (await ask('wek', {}, 10000)).r || 'fout', address: () => ask('adres'), settings: () => send('rechten'),
    light(v) { if (v !== lit) { lit = v; send('licht', { aan: v }); } },
  };
})();
