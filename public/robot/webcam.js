'use strict';
// Sends the camera picture straight to the PC (WebRTC on the home network) while the face following keeps using it.
// Off until you tap the button; the server only passes on the connection data. No sound is sent.
window.JefCam = (() => {
  const post = (body) => fetch('/api/webcam', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'brain' }, body: JSON.stringify(body) });
  const gathered = (pc) => new Promise((done) => {
    if (pc.iceGatheringState === 'complete') return done();
    pc.addEventListener('icegatheringstatechange', () => pc.iceGatheringState === 'complete' && done()); setTimeout(done, 2000);
  });
  function create(button, stream) {
    const track = stream.getVideoTracks()[0], peers = new Map();
    let run = 0;   // 0 = off
    const show = (note) => {
      const n = [...peers.values()].filter((p) => p.connectionState === 'connected').length;
      button.classList.toggle('on', !!run); button.setAttribute('aria-pressed', String(!!run));
      button.textContent = note || (run ? (n ? 'Webcam aan: pc kijkt mee' : 'Webcam aan: wacht op pc') : 'Webcam naar pc');
    };
    // Same camera, sharper picture while the PC watches.
    const size = (width, height, frameRate) => track.applyConstraints({ facingMode: 'user', width: { ideal: width }, height: { ideal: height }, frameRate: { ideal: frameRate } }).catch(() => {});
    function drop(id) { const p = peers.get(id); if (p) { peers.delete(id); p.close(); } }
    async function answer(id, sdp) {
      const pc = new RTCPeerConnection(); peers.set(id, pc);   // no outside servers: only the home network
      pc.onconnectionstatechange = () => { if (pc.connectionState === 'failed') drop(id); show(); };
      setTimeout(() => { if (!['connected', 'disconnected'].includes(pc.connectionState)) drop(id); }, 20000);
      await pc.setRemoteDescription({ type: 'offer', sdp });
      const sender = pc.addTrack(track, stream);
      await pc.setLocalDescription(await pc.createAnswer());
      const q = sender.getParameters(); if (q.encodings && q.encodings[0]) { q.encodings[0].maxBitrate = 5e6; await sender.setParameters(q).catch(() => {}); }
      await gathered(pc);
      if (run && peers.get(id) === pc) await post({ me: 'phone', on: true, id, answer: pc.localDescription.sdp });
    }
    async function poll(mine) {
      if (run !== mine) return;
      try {
        const r = await post({ me: 'phone', on: true });
        if (run !== mine) return void post({ me: 'phone', on: false }).catch(() => {});
        if (r.status === 401) return stop('Eerst inloggen in je brain');
        if (r.ok) for (const o of (await r.json()).offers) if (run === mine && !peers.has(o.id)) answer(o.id, o.sdp).catch(() => drop(o.id));
      } catch (_) {}   // no internet for a moment: a running picture goes on
      setTimeout(poll, 1500, mine);
    }
    function start() { run = Date.now(); size(1280, 720, 30); show(); poll(run); }
    function stop(note) {
      run = 0; for (const id of [...peers.keys()]) drop(id);
      post({ me: 'phone', on: false }).catch(() => {}); size(320, 240, 30); show(note);
    }
    button.onclick = () => (run ? stop() : start());
    track.addEventListener('ended', () => { if (run) stop('Camera gestopt'); });
    show(); button.hidden = false;
  }
  return { create };
})();
