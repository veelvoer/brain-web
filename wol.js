'use strict';
// Turns the PC on (Wake-on-LAN). A browser cannot send that packet and this server is not in your house, so a small
// ESP32 on your own Wi-Fi does it: it calls in here over HTTPS and waits for "wake". It is the only one that knows
// your Wi-Fi password and the PC's network address; neither ever comes here.
//   phone (signed in): POST /api/wol { t: 'status' | 'code' | 'wek' | 'vergeet' }
//   ESP32, once:       POST /api/wol/koppel { code, hash }   hash = sha256(token); the token is made on the ESP32 and stays there
//   ESP32, always:     POST /api/wol/kastje  Authorization: Bearer <token>, { n, eerste?, klaar?, goed? }  -> {} or { wek, mac } (long poll)
// n is a fresh random number per question and mac = HMAC(hash, 'wek|n|wek'), so an old answer played again does nothing.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const HEX32 = /^[0-9a-f]{32}$/, HEX64 = /^[0-9a-f]{64}$/;
const ABC = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';   // no I, L, O, U
const clean = (t) => String(t || '').toUpperCase().replace(/[^0-9A-Z]/g, '').replace(/O/g, '0').replace(/[IL]/g, '1');

function createWol({ bad, readBody, sendJson, clientIp, stateDir, holdMs = 25000, wakeMs = 20000, graceMs = 90000, codeMs = 3600000 }) {
  const file = stateDir && path.join(stateDir, 'wol.json');
  let box = null, code = null;   // box: { hash, seen, poll }, code: { code, until, hash? }
  if (file) try {
    const s = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (s && HEX64.test(s.hash)) box = { hash: s.hash, seen: Date.now(), poll: null };   // it calls back within seconds after a restart
    if (s && s.code && s.code.until > Date.now()) code = s.code;
  } catch (e) { if (e.code !== 'ENOENT') console.error('wol.json:', e.message); }
  function save() {
    if (!file) return;
    try { fs.writeFileSync(file + '.new', JSON.stringify({ hash: box && box.hash, code }), { mode: 0o600 }); fs.renameSync(file + '.new', file); }
    catch (e) { console.error('wol.json:', e.message); throw bad('Could not save.', 500); }
  }

  const hits = new Map();
  function limit(key, max) {   // per minute
    const now = Date.now();
    if (hits.size > 2000) for (const [k, h] of hits) if (now > h.until) hits.delete(k);
    let h = hits.get(key);
    if (!h || now > h.until) hits.set(key, h = { n: 0, until: now + 60000 });
    if (++h.n > max) throw bad('Too many requests.', 429);
  }

  function endPoll(b, status, body) {
    const p = b && b.poll; if (!p) return;
    b.poll = null; clearTimeout(p.timer); b.seen = Date.now();
    if (!p.res.destroyed) sendJson(p.res, status, body);
  }
  const online = () => !!box && (!!box.poll || Date.now() - box.seen < graceMs);

  // ---------- one wake at a time; it is dropped after wakeMs, so the PC never starts by surprise later ----------
  let order = null;   // { id, sent, promise, finish }
  function wake() {
    if (order) return order.promise;
    const o = order = { id: crypto.randomBytes(16).toString('hex'), sent: false };
    o.promise = new Promise((done) => {
      const timer = setTimeout(() => {
        if (box && box.poll) { clearTimeout(box.poll.timer); box.poll.res.destroy(); box.poll = null; }
        if (box) box.seen = 0;
        o.finish(o.sent ? 'stil' : 'offline');
      }, wakeMs);
      o.finish = (r) => { clearTimeout(timer); if (order === o) order = null; done(r); };
    });
    give();
    return o.promise;
  }
  function give() {
    if (!order || !box || !box.poll) return;
    order.sent = true;
    endPoll(box, 200, { wek: order.id, mac: crypto.createHmac('sha256', box.hash).update(`wek|${box.poll.n}|${order.id}`).digest('hex') });
  }
  function drop(result) { endPoll(box, 401, { error: 'Not paired' }); if (order) order.finish(result); box = null; }

  async function phone(req, res) {
    limit('phone', 120);
    const b = await readBody(req, 1000), t = b && b.t;
    if (t === 'status') return sendJson(res, 200, { gekoppeld: !!box, online: online(), code: !!(code && !code.hash && code.until > Date.now()) });
    if (t === 'code') {
      limit('code', 10);
      code = { code: Array.from({ length: 8 }, () => ABC[crypto.randomInt(32)]).join(''), until: Date.now() + codeMs };
      save();
      return sendJson(res, 200, { code: code.code.slice(0, 4) + '-' + code.code.slice(4), minuten: Math.round(codeMs / 60000) });
    }
    if (t === 'vergeet') { drop('geen'); code = null; save(); return sendJson(res, 200, { ok: true }); }
    if (t !== 'wek') throw bad('Bad request');
    if (!box) return sendJson(res, 200, { uitslag: 'geen' });
    if (!online()) return sendJson(res, 200, { uitslag: 'offline' });
    limit('wek', 6);
    const uitslag = await wake();
    if (!res.destroyed) sendJson(res, 200, { uitslag });
  }

  async function pair(req, res) {
    limit('koppel ' + clientIp(req), 10); limit('koppel', 200);
    const b = await readBody(req, 1000);
    if (!b || typeof b.code !== 'string' || b.code.length > 40 || !HEX64.test(b.hash)) throw bad('Bad request');
    const given = crypto.createHash('sha256').update(clean(b.code)).digest();
    if (!code || code.until < Date.now() || !crypto.timingSafeEqual(given, crypto.createHash('sha256').update(code.code).digest())) throw bad('Wrong or old code', 403);
    if (code.hash && code.hash !== b.hash) throw bad('Wrong or old code', 403);   // used once; the same box may repeat it when our answer got lost
    if (!box || box.hash !== b.hash) { drop('geen'); box = { hash: b.hash, seen: Date.now(), poll: null }; }
    code.hash = b.hash;
    save();
    sendJson(res, 200, { ok: true });
  }

  async function device(req, res) {
    const token = /^Bearer ([0-9a-f]{64})$/.exec(req.headers.authorization || '');
    const hash = token && crypto.createHash('sha256').update(token[1]).digest('hex');   // comparing hashes leaks nothing useful in its timing
    if (!box || hash !== box.hash) { limit('kastje ' + clientIp(req), 40); throw bad('Not paired', 401); }
    limit('kastje', 120);
    const own = box, b = await readBody(req, 1000);
    if (!b || !HEX32.test(b.n)) throw bad('Bad request');
    if (own !== box) throw bad('Not paired', 401);
    if (order && b.klaar === order.id) order.finish(b.goed === false ? 'fout' : 'ok');
    endPoll(own, 409, { error: 'Another connection took over' });
    own.seen = Date.now();
    if (res.destroyed) return;
    if (b.eerste === true && !order) return sendJson(res, 200, {});   // just back: tell it at once that the connection works
    const p = own.poll = { res, n: b.n, timer: setTimeout(() => endPoll(own, 200, {}), holdMs) };
    res.on('close', () => { if (own.poll === p) { clearTimeout(p.timer); own.poll = null; own.seen = Date.now(); } });
    give();
  }
  const close = () => { endPoll(box, 503, { error: 'Restarting' }); };
  return { phone, pair, device, close };
}
module.exports = { createWol };
