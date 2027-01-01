'use strict';
// Hands-free: starts without a tap when Chrome allows it, and gets itself out of trouble. Loaded last.
// Without a tap needs: microphone already allowed, and sound allowed (Jefke installed as an app, or you came here by tapping on this site).
window.JefAuto = (() => {
  const QUIET = 'jef-herstart', IDLE = 60000, STUCK = { think: 90000, talk: 60000 };
  let alone = false, last = '', since = performance.now(), falls = 0, tag = null, nextLook = performance.now() + 600000;   // alone: after a reload he can start again without you
  const seen = () => document.visibilityState === 'visible';
  const allowed = (name) => navigator.permissions.query({ name }).then((p) => p.state === 'granted', () => false);
  async function sound() {   // may this page make sound without a tap?
    const AC = window.AudioContext || window.webkitAudioContext; if (!AC) return false;
    const c = actx || new AC(); if (c.state !== 'running') { c.resume().catch(() => {}); for (let i = 0; i < 12 && c.state !== 'running'; i++) await new Promise((f) => setTimeout(f, 80)); }
    if (c.state === 'running') { actx = actx || c; if (actx !== c) c.close(); return true; }
    if (c !== actx) c.close(); return false;
  }
  async function boot() {
    let quiet = false; try { quiet = sessionStorage.getItem(QUIET) === 'ja'; sessionStorage.removeItem(QUIET); } catch (_) {}
    if ('serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js').catch(() => {});   // the page also opens when the internet is down
    if (!(await allowed('microphone')) || !(await sound())) return;
    alone = true;
    if (!running && !JefSleep.on) begin(quiet);
  }
  function restart() { try { sessionStorage.setItem(QUIET, 'ja'); } catch (_) {} location.reload(); }
  const calm = () => (running || JefSleep.on) && state === 'idle' && !rec && !wanted() && !JefStem.busy && !JefUnlock.busy && !JefCam.on && ['menu', 'gpaneel', 'npaneel', 'kpaneel', 'cmd'].every((id) => $(id).hidden);
  // A new version on the server: take it over when nobody is using him.
  async function fresh() {
    nextLook = performance.now() + 600000;
    const r = await fetch('./', { method: 'HEAD', cache: 'no-store' }).catch(() => null), t = r && r.ok && r.headers.get('ETag'); if (!t) return;
    if (tag && t !== tag && alone && calm()) return restart(); tag = tag || t;
  }
  let loggedOut = false;
  async function check() {
    if (!seen()) { since = performance.now(); return; }
    const now = performance.now(), mark = [state, turn, lastSaid, JefStem.busy].join('|');
    if (mark !== last) { last = mark; since = now; }
    JefNet.awake();
    if (!running) { if (JefSleep.on && now > nextLook) fresh(); return; }
    if (actx && actx.state !== 'running') actx.resume().catch(() => {});   // after a phone call
    if (STUCK[state] && now - since > STUCK[state] && !JefStem.busy) {   // something never ended
      console.warn('vastgelopen:', state); turn++; if (ctl) ctl.abort(); hush(); dropRec(); afterTalk = null; chat = follow = false; asked = -1e9; state = 'idle'; since = now; JefVision.done();
      if (++falls > 2 && alone) return restart();
    }
    if (paused && !JefSleep.on) {
      if (loggedOut) { const r = await fetch('/api/me', { headers: { 'X-Requested-With': 'brain' } }).then((x) => x.status, () => 0); if (r !== 200 || !loggedOut) return; loggedOut = false; paused = false; warn(''); return rest(0); }
      if (await allowed('microphone') && paused && !loggedOut) { paused = false; warn(''); start(true); }   // allowed again, or another app let go of it
    } else if (now > nextLook && now - since > IDLE) fresh();
  }
  setInterval(() => check().catch(() => {}), 5000);
  document.addEventListener('visibilitychange', () => { if (seen() && actx) actx.resume().catch(() => {}); });
  fetch('./', { method: 'HEAD', cache: 'no-store' }).then((r) => { tag = r.ok && r.headers.get('ETag'); }, () => {});
  return { boot, logout() { loggedOut = true; }, check, fresh, get alone() { return alone; } };
})();
