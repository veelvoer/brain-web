'use strict';
// PC side of the phone webcam: shows the picture full window, for example as an OBS browser source. Add ?vul to fill the window (crops).
const $ = (id) => document.getElementById(id), v = $('v');
const post = (route, body) => fetch('/api/' + route, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'brain' }, body: JSON.stringify(body) });
if (new URLSearchParams(location.search).has('vul')) v.classList.add('fill');
let pc = null, id = '', answered = false, since = 0, tries = 0;
const say = (t) => { if ($('msg').textContent !== t) $('msg').textContent = t; };
function close() { if (pc) pc.close(); pc = null; v.srcObject = null; }
const gathered = (p) => new Promise((done) => {
  if (p.iceGatheringState === 'complete') return done();
  p.addEventListener('icegatheringstatechange', () => p.iceGatheringState === 'complete' && done()); setTimeout(done, 2000);
});
async function offer() {
  close();
  const p = pc = new RTCPeerConnection(); id = crypto.randomUUID(); answered = false; since = Date.now(); tries++;
  p.addTransceiver('video', { direction: 'recvonly' });
  p.ontrack = (e) => { v.srcObject = new MediaStream([e.track]); v.play().catch(() => {}); };
  await p.setLocalDescription(await p.createOffer());
  await gathered(p);
  return post('webcam', { me: 'pc', id, offer: p.localDescription.sdp });
}
async function round() {
  const r = await post('webcam', { me: 'pc', id });
  if (r.status === 401) { close(); say('Log één keer in.'); $('login').hidden = false; return false; }
  if (!r.ok) return true;
  const j = await r.json(), live = pc && pc.connectionState === 'connected';
  if (!j.on) { if (j.off || !live) { close(); tries = 0; say('Tik op de telefoon op "Webcam naar pc".'); } return true; }
  if (live) { tries = 0; say(''); return true; }
  if (pc && j.answer && !answered) { answered = true; await pc.setRemoteDescription({ type: 'answer', sdp: j.answer }); return true; }
  say(tries > 1 ? 'Geen verbinding. Zitten pc en telefoon op hetzelfde netwerk?' : 'Verbinden…');
  if (!pc || pc.connectionState === 'failed' || Date.now() - since > 12000) await offer();
  return true;
}
async function loop() {
  let more = true;
  try { more = await round(); } catch (_) { /* server away for a moment */ }
  if (more) setTimeout(loop, 1000);
}
$('login').onsubmit = async (e) => {
  e.preventDefault();
  const password = $('pw').value; $('pw').value = '';
  const r = await post('login', { password }).catch(() => null);
  if (r && r.ok) { $('login').hidden = true; say(''); loop(); } else say(r && r.status === 429 ? 'Te veel pogingen. Wacht een kwartier.' : 'Dat klopt niet, probeer opnieuw.');
};
loop();

// A frozen last frame could still unlock the PC with face recognition: go black after 2 s without new frames.
// Own timer, so it also works while the server is unreachable.
let frames = 0, fresh = 0;
v.style.opacity = '0';
setInterval(async () => {
  let n = 0;
  try { if (pc) (await pc.getStats()).forEach((s) => { if (s.type === 'inbound-rtp' && s.kind === 'video') n = s.framesDecoded || 0; }); } catch (_) { /* closed */ }
  if (n !== frames) { frames = n; fresh = n ? Date.now() : 0; }
  v.style.opacity = pc && Date.now() - fresh < 2000 ? '1' : '0';
}, 500);
