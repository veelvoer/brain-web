'use strict';
// Relay between the robot page (signed-in phone) and the lock daemon on your PC. Memory only, nothing runs here.
// Phone and PC sign their messages with a key made from the pairing code. This server never gets that code or key:
// it sees who is there and can drop messages, but it cannot make up an unlock or a fake "PC is open".
//   phone: POST /api/jef     { kanaal, id, t: 'vraag' }  or  { ..., t: 'doe', actie, nonce, mac }  -> the PC's signed answer
//          { ..., t: 'lijst' } -> the signed names of the actions this PC allows (never the commands)
//          { ..., t: 'vrij', cmd, naam?, modus?, nonce, mac } -> a signed command (modus: how it was approved; the PC decides what that allows); { ..., t: 'taak', taak } -> how it went (output encrypted)
//   PC:    POST /api/jef/pc  Authorization: Bearer <token>, { antwoorden: [...] }  -> { berichten: [...] } (long poll)
//   webcam: PC POST /api/jef/cam (same token): {} waits until the phone's camera is on -> { aan }; { id, sdp, mac } -> { aan, antwoord, mac }.
//          The phone's side goes through POST /api/webcam (camPhone). Connection data only, signed by both ends: the video never comes here.
// kanaal = sha256(token): the signed-in phone registers its PC simply by asking for it.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const HEX32 = /^[0-9a-f]{32}$/, HEX64 = /^[0-9a-f]{64}$/;
const STATES = ['open', 'slot', 'onbekend'], RESULTS = ['ok', 'fout', 'verlopen', 'wacht', 'onbekend', 'weg', 'slot', 'niets', 'klik', 'bezig', 'nee', 'geenklik', 'tijd', 'uit', 'bezet', 'vraag', 'vraagk', 'terminal', 'nooit'];
const ACTION = /^(open|slot|a:[a-z0-9][a-z0-9-]{0,23})$/;   // a:<name>: the PC looks the name up in its own list
const COMMAND = /^[ -~\u00c0-\u024f]{1,1000}$/, OUTPUT = /^[0-9a-f]{0,620000}$/, MODES = ['kijk', 'kijk2', 'ja', 'klik'];
const okSdp = (x) => typeof x === 'string' && x.length > 0 && x.length < 16000;
const MAX_CHANNELS = 4, MAX_WAITING = 16;

function createPcLink({ bad, readBody, sendJson, clientIp, stateDir, holdMs = 20000, askMs = 5000, doMs = 14000 }) {
  const file = stateDir && path.join(stateDir, 'pclink.json');
  const channels = new Map();   // kanaal -> { seen, poll, queue, waiting }, most recently used last
  const add = (k) => { const c = { seen: 0, poll: null, queue: [], waiting: new Map(), cam: { phoneAt: 0, offer: null, wait: null } }; channels.set(k, c); return c; };
  if (file) try { for (const k of JSON.parse(fs.readFileSync(file, 'utf8')).slice(-MAX_CHANNELS)) if (HEX64.test(k)) add(k); } catch (e) { if (e.code !== 'ENOENT') console.error('pclink.json:', e.message); }
  const save = () => { if (file) fs.promises.writeFile(file, JSON.stringify([...channels.keys()]), { mode: 0o600 }).catch((e) => console.error('pclink.json:', e.message)); };

  const hits = new Map();
  function limit(key, max) {   // per minute
    const now = Date.now();
    if (hits.size > 2000) for (const [k, h] of hits) if (now > h.until) hits.delete(k);
    let h = hits.get(key);
    if (!h || now > h.until) hits.set(key, h = { n: 0, until: now + 60000 });
    if (++h.n > max) throw bad('Too many requests.', 429);
  }

  function endPoll(c, status, body) {
    const p = c.poll; if (!p) return;
    c.poll = null; clearTimeout(p.timer); c.seen = Date.now();
    sendJson(p.res, status, body);
  }
  const flush = (c) => { if (c.poll && c.queue.length) endPoll(c, 200, { berichten: c.queue.splice(0) }); };
  const here = (c) => !!c.poll || c.waiting.size > 0 || Date.now() - c.seen < 4000;

  async function phone(req, res) {
    limit('phone', 240);
    const b = await readBody(req, 6000);
    if (!b || !HEX64.test(b.kanaal) || !HEX32.test(b.id)) throw bad('Bad request');
    let m;
    if (b.t === 'vraag' || b.t === 'lijst') m = { id: b.id, t: b.t };
    else if (b.t === 'doe' && typeof b.actie === 'string' && ACTION.test(b.actie) && HEX32.test(b.nonce) && HEX64.test(b.mac)) m = { id: b.id, t: 'doe', actie: b.actie, nonce: b.nonce, mac: b.mac };
    else if (b.t === 'vrij' && typeof b.cmd === 'string' && COMMAND.test(b.cmd) && (b.naam === undefined || (typeof b.naam === 'string' && b.naam.length <= 40)) && (b.modus === undefined || MODES.includes(b.modus)) && HEX32.test(b.nonce) && HEX64.test(b.mac)) m = { id: b.id, t: 'vrij', cmd: b.cmd, ...(b.naam ? { naam: b.naam } : {}), ...(b.modus ? { modus: b.modus } : {}), nonce: b.nonce, mac: b.mac };
    else if (b.t === 'taak' && HEX32.test(b.taak)) m = { id: b.id, t: 'taak', taak: b.taak };
    else throw bad('Bad request');
    if (m.t === 'doe' || m.t === 'vrij') limit('doe', 60);
    let c = channels.get(b.kanaal);
    if (c) { channels.delete(b.kanaal); channels.set(b.kanaal, c); }
    else {
      c = add(b.kanaal);
      while (channels.size > MAX_CHANNELS) { const [k, old] = channels.entries().next().value; endPoll(old, 401, { error: 'Not paired' }); endCam(old, 401, { error: 'Not paired' }); channels.delete(k); }
      save();
    }
    if (!here(c)) return sendJson(res, 200, { offline: true });
    if (c.waiting.size >= MAX_WAITING || c.waiting.has(m.id)) throw bad('Too many requests.', 429);
    const answer = await new Promise((done) => {
      const finish = (v) => { clearTimeout(timer); c.waiting.delete(m.id); done(v); };
      const timer = setTimeout(() => {   // no answer: that connection is dead (PC asleep)
        c.queue = []; c.seen = 0;
        if (c.poll) { clearTimeout(c.poll.timer); c.poll.res.destroy(); c.poll = null; }
        for (const f of [...c.waiting.values()]) f(null);
      }, m.t === 'doe' || m.t === 'vrij' ? doMs : askMs);
      c.waiting.set(m.id, finish);
      res.on('close', () => { if (c.waiting.get(m.id) === finish) { c.queue = c.queue.filter((x) => x !== m); finish(null); } });
      c.queue.push(m); flush(c);
    });
    if (res.destroyed) return;
    sendJson(res, 200, answer || { offline: true });
  }

  function paired(req) {
    const token = /^Bearer ([0-9a-f]{64})$/.exec(req.headers.authorization || '');
    const c = token && channels.get(crypto.createHash('sha256').update(token[1]).digest('hex'));   // a lookup by hash leaks nothing useful in its timing
    if (!c) { limit('pc ' + clientIp(req), 40); throw bad('Not paired', 401); }
    return c;
  }

  // ---------- phone as webcam: passes one signed offer from the PC and one signed answer from the phone ----------
  function endCam(c, status, body) {
    const w = c.cam.wait; if (!w) return;
    c.cam.wait = null; clearTimeout(w.timer); if (!w.res.destroyed) sendJson(w.res, status, body);
  }
  const camOn = (c) => Date.now() - c.cam.phoneAt < 8000;
  // Called with the phone's (signed-in) POST /api/webcam. Returns the PC's open offer, or null.
  function camPhone(b) {
    const c = HEX64.test(b.kanaal) && channels.get(b.kanaal); if (!c) return null;
    const m = c.cam;
    if (!b.on) { m.phoneAt = 0; m.offer = null; endCam(c, 200, { aan: false }); return null; }
    m.phoneAt = Date.now();
    if (m.offer && m.offer.id === b.id && okSdp(b.answer) && HEX64.test(b.mac)) { m.offer = null; endCam(c, 200, { aan: true, antwoord: b.answer, mac: b.mac }); }
    else if (m.wait && !m.wait.offer) endCam(c, 200, { aan: true });
    if (m.offer && Date.now() - m.offer.at > 20000) m.offer = null;
    return m.offer && { id: m.offer.id, sdp: m.offer.sdp, mac: m.offer.mac };
  }
  async function cam(req, res) {
    const c = paired(req), m = c.cam;
    limit(m, 120);
    const b = await readBody(req, 20000), offer = b.sdp !== undefined;
    if (offer && !(HEX32.test(b.id) && okSdp(b.sdp) && HEX64.test(b.mac))) throw bad('Bad request');
    endCam(c, 409, { error: 'Another connection took over' });
    m.offer = offer ? { id: b.id, sdp: b.sdp, mac: b.mac, at: Date.now() } : null;
    if (!offer && camOn(c)) return sendJson(res, 200, { aan: true });
    if (res.destroyed) return;
    const w = m.wait = { res, offer, timer: setTimeout(() => { m.offer = null; endCam(c, 200, { aan: camOn(c) }); }, offer ? 10000 : holdMs) };
    res.on('close', () => { if (m.wait === w) { clearTimeout(w.timer); m.wait = null; m.offer = null; } });
  }

  async function pc(req, res) {
    const c = paired(req);
    limit(c, 900);
    const b = await readBody(req, 900000);   // a screenshot he asked for, encrypted
    for (const a of (Array.isArray(b.antwoorden) ? b.antwoorden : []).slice(0, MAX_WAITING)) {
      const done = a && c.waiting.get(a.id);
      if (!done || !HEX64.test(a.mac)) continue;
      if (typeof a.lijst === 'string' && a.lijst.length <= 8000) { done({ lijst: a.lijst, mac: a.mac }); continue; }
      if (!STATES.includes(a.toestand)) continue;
      if (RESULTS.includes(a.uitslag)) done({ toestand: a.toestand, uitslag: a.uitslag, mac: a.mac, ...(typeof a.uit === 'string' && OUTPUT.test(a.uit) ? { uit: a.uit } : {}) });
      else if (HEX32.test(a.nonce)) done({ toestand: a.toestand, nonce: a.nonce, mac: a.mac, ...(/^[0-9a-f]{16}$/.test(a.l) ? { l: a.l } : {}) });
    }
    if (b.test) return sendJson(res, 200, { berichten: [] });   // `jef-nfc status`
    endPoll(c, 409, { error: 'Another connection took over' });
    c.seen = Date.now();
    if (res.destroyed) return;
    const p = c.poll = { res, timer: setTimeout(() => endPoll(c, 200, { berichten: [] }), holdMs) };
    res.on('close', () => { if (c.poll === p) { clearTimeout(p.timer); c.poll = null; c.seen = 0; } });
    flush(c);
  }
  const close = () => { for (const c of channels.values()) { endPoll(c, 503, { error: 'Restarting' }); endCam(c, 503, { error: 'Restarting' }); } };
  return { phone, pc, cam, camPhone, close };
}
module.exports = { createPcLink };
