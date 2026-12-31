'use strict';
// Phone as webcam: sends the camera picture straight to the PC (WebRTC on the home network) while the face following keeps using it.
// Off until you switch it on; then it comes back by itself every time this page runs. No sound is sent.
// With a paired PC only that PC can watch (signed offers, see net.js). Without pairing: webcam.html, signed in with the brain password.
window.JefCam = (() => {
  const STORE = 'jef-webcam';
  const post = (body) => fetch('/api/webcam', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'brain' }, body: JSON.stringify(body) });
  const gathered = (pc) => new Promise((done) => {
    if (pc.iceGatheringState === 'complete') return done();
    pc.addEventListener('icegatheringstatechange', () => pc.iceGatheringState === 'complete' && done()); setTimeout(done, 2000);
  });
  let on = false; try { on = localStorage.getItem(STORE) === 'aan'; } catch (_) {}
  let button = null, stream = null, track = null, timer = 0, note = '', changed = () => {};
  const peers = new Map();   // id -> RTCPeerConnection
  const watched = () => [...peers.values()].some((p) => p.connectionState === 'connected');
  function show() {
    button.classList.toggle('on', on); button.setAttribute('aria-checked', String(on));
    button.textContent = !on ? 'Webcam naar pc: uit' : 'Webcam naar pc: aan (' + (note || (!track ? 'camera start…' : watched() ? 'pc krijgt beeld' : 'wacht op pc')) + ')';
  }
  // Same camera, sharper picture while it is a webcam.
  const size = () => { if (track) track.applyConstraints({ facingMode: 'user', width: { ideal: on ? 1280 : 640 }, height: { ideal: on ? 720 : 480 }, frameRate: { ideal: on ? 30 : 15 } }).catch(() => {}); };
  function drop(id) { const p = peers.get(id); if (p) { peers.delete(id); p.close(); } }
  async function answer(o, link) {
    if (link) { if (!(await link.real(o.mac, 'pc', 'webcam', o.id, o.sdp))) return; for (const id of [...peers.keys()]) drop(id); }   // one paired PC: a new offer replaces the old picture
    if (!on || !track || peers.has(o.id)) return;
    const pc = new RTCPeerConnection(); peers.set(o.id, pc);   // no outside servers: only the home network
    pc.onconnectionstatechange = () => { if (pc.connectionState === 'failed') drop(o.id); show(); };
    setTimeout(() => { if (!['connected', 'disconnected'].includes(pc.connectionState) && peers.get(o.id) === pc) drop(o.id); }, 15000);
    try {
      await pc.setRemoteDescription({ type: 'offer', sdp: o.sdp });
      const sender = pc.addTrack(track, stream);
      await pc.setLocalDescription(await pc.createAnswer());
      const q = sender.getParameters(); if (q.encodings && q.encodings[0]) { q.encodings[0].maxBitrate = 5e6; await sender.setParameters(q).catch(() => {}); }
      await gathered(pc);
      if (!on || peers.get(o.id) !== pc) return;
      const sdp = pc.localDescription.sdp;
      await post({ me: 'phone', on: true, id: o.id, answer: sdp, ...(link ? { kanaal: link.channel, mac: await link.sign('gsm', 'webcam', o.id, o.mac, sdp) } : {}) });
    } catch (_) { drop(o.id); }
  }
  async function poll() {
    clearTimeout(timer);
    if (!on) return;
    let wait = watched() ? 4000 : 1500;
    if (track) try {
      const link = await JefNet.webcam(), r = await post({ me: 'phone', on: true, ...(link ? { kanaal: link.channel } : {}) });
      note = r.status === 401 ? 'log eerst in op je brain' : '';
      if (r.status === 401) wait = 15000;
      if (r.ok && on) { const j = await r.json(); if (!link) for (const o of j.offers) answer(o); else if (j.pc && !peers.has(j.pc.id)) answer(j.pc, link).catch(() => {}); }
    } catch (_) { note = watched() ? '' : 'geen internet'; }   // a running picture goes on
    if (!on) return void bye();
    show(); clearTimeout(timer); timer = setTimeout(poll, wait);
  }
  const bye = async () => { try { const link = await JefNet.webcam(); await post({ me: 'phone', on: false, ...(link ? { kanaal: link.channel } : {}) }); } catch (_) {} };
  function set(v) {
    on = v; note = ''; try { localStorage.setItem(STORE, v ? 'aan' : 'uit'); } catch (_) {}
    if (!v) { clearTimeout(timer); for (const id of [...peers.keys()]) drop(id); bye(); }
    size(); show(); changed(v); if (v) poll();
  }
  // f(on) runs when the switch changes
  function init(b, f) { button = b; changed = f; b.hidden = false; b.onclick = () => set(!on); document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') poll(); }); show(); }
  // The camera (re)started; null = it stopped.
  function use(s) {
    stream = s; track = s ? s.getVideoTracks()[0] : null; note = '';
    if (track) { for (const p of peers.values()) for (const x of p.getSenders()) x.replaceTrack(track).catch(() => {}); if (on) size(); poll(); }
    show();
  }
  return { init, use, say(t) { note = t; show(); }, get on() { return on; } };
})();
