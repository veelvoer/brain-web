'use strict';
// node --test test/wol.test.js   The relay that wakes the PC, with a fake device over real HTTP.
// With KASTJE=<compiled test/kastje.cpp> the device is the real firmware logic.
const test = require('node:test');
const assert = require('node:assert');
const http = require('http'), fs = require('fs'), os = require('os'), path = require('path'), crypto = require('crypto'), dgram = require('dgram');
const { spawn } = require('child_process');
const { createWol } = require('../wol');

class E extends Error { constructor(m, s = 400) { super(m); this.status = s; } }
const bad = (m, s) => new E(m, s);
const sendJson = (res, s, o) => { res.writeHead(s, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(o)); };
const readBody = (req, max) => new Promise((ok, no) => { let b = ''; req.on('data', (d) => { b += d; if (b.length > max) no(bad('big', 413)); }); req.on('end', () => { try { ok(JSON.parse(b || '{}')); } catch { no(bad('json')); } }); });
const sha = (t) => crypto.createHash('sha256').update(t).digest('hex'), rnd = (n) => crypto.randomBytes(n).toString('hex');

async function setup(t, opt = {}, dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wol-'))) {
  const wol = createWol({ bad, readBody, sendJson, clientIp: (r) => r.headers['x-ip'] || '1', stateDir: dir, holdMs: 400, wakeMs: 700, ...opt });
  const srv = http.createServer((req, res) => {
    const f = { '/api/wol': wol.phone, '/api/wol/koppel': wol.pair, '/api/wol/kastje': wol.device }[req.url];
    f(req, res).catch((e) => { if (!res.headersSent) sendJson(res, e.status || 500, { error: e.message }); });
  });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  const port = srv.address().port;
  t.after(() => { wol.close(); srv.closeAllConnections(); srv.close(); });
  const post = async (p, body, headers = {}) => { const r = await fetch(`http://127.0.0.1:${port}${p}`, { method: 'POST', body: JSON.stringify(body), headers }); return { status: r.status, ...(await r.json()) }; };
  const phone = (x) => post('/api/wol', { t: x });
  const device = (token, b = {}) => post('/api/wol/kastje', { n: rnd(16), ...b }, { Authorization: 'Bearer ' + token });
  const pair = async () => { const token = rnd(32), { code } = await phone('code'); assert.equal((await post('/api/wol/koppel', { code, hash: sha(token) })).status, 200); return token; };
  return { wol, post, phone, device, pair, port, dir };
}

test('pairing: one code, one device', async (t) => {
  const s = await setup(t), h = sha('x'), h2 = sha('y');
  assert.deepEqual(await s.phone('status'), { status: 200, gekoppeld: false, online: false, code: false });
  assert.equal((await s.phone('wek')).uitslag, 'geen');
  assert.equal((await s.post('/api/wol/koppel', { code: '00000000', hash: h })).status, 403);
  const { code } = await s.phone('code');
  assert.match(code, /^[0-9A-Z]{4}-[0-9A-Z]{4}$/);
  assert.equal((await s.post('/api/wol/koppel', { code: 'ZZZZZZZZ', hash: h })).status, 403);
  assert.equal((await s.post('/api/wol/koppel', { code: code.toLowerCase(), hash: h })).status, 200);
  assert.equal((await s.post('/api/wol/koppel', { code, hash: h })).status, 200, 'the same device may repeat it');
  assert.equal((await s.post('/api/wol/koppel', { code, hash: h2 })).status, 403, 'another may not');
  assert.equal((await s.phone('status')).gekoppeld, true);
  const saved = fs.readFileSync(path.join(s.dir, 'wol.json'), 'utf8');
  assert.equal(fs.statSync(path.join(s.dir, 'wol.json')).mode & 0o777, 0o600);
  assert.ok(saved.includes(h));
});
test('an old code stops working', async (t) => {
  const s = await setup(t, { codeMs: 50 }), { code } = await s.phone('code');
  await new Promise((r) => setTimeout(r, 80));
  assert.equal((await s.post('/api/wol/koppel', { code, hash: sha('x') })).status, 403);
});
test('guessing codes is slowed down per address', async (t) => {
  const s = await setup(t); let last;
  for (let i = 0; i < 11; i++) last = await s.post('/api/wol/koppel', { code: 'AAAAAAAA', hash: sha('x') });
  assert.equal(last.status, 429);
  assert.equal((await s.post('/api/wol/koppel', { code: 'AAAAAAAA', hash: sha('x') }, { 'x-ip': '2' })).status, 403);
});
test('wake: signed for this question only, confirmed by the device', async (t) => {
  const s = await setup(t), token = await s.pair(), n = rnd(16);
  assert.equal((await s.device(rnd(32))).status, 401);
  assert.equal((await s.device(token, { eerste: true })).wek, undefined);
  const poll = s.device(token, { n }), wake = s.phone('wek');
  const a = await poll;
  assert.equal(a.mac, crypto.createHmac('sha256', sha(token)).update(`wek|${n}|${a.wek}`).digest('hex'));
  const next = s.device(token, { klaar: a.wek, goed: true });
  assert.equal((await wake).uitslag, 'ok');
  assert.equal((await next).wek, undefined, 'not woken twice');
});
test('two taps make one wake; a failed send is reported', async (t) => {
  const s = await setup(t), token = await s.pair(), poll = s.device(token), a = s.phone('wek'), b = s.phone('wek');
  const got = await poll; s.device(token, { klaar: got.wek, goed: false });
  assert.deepEqual([(await a).uitslag, (await b).uitslag], ['fout', 'fout']);
});
test('no answer: stil, and the order does not wake the PC later', async (t) => {
  const s = await setup(t), token = await s.pair(), poll = s.device(token), wake = s.phone('wek');
  await poll; assert.equal((await wake).uitslag, 'stil');
  assert.equal((await s.phone('wek')).uitslag, 'offline');
  assert.equal((await s.device(token)).wek, undefined);
});
test('reconnecting device still gets the order, also when the first answer got lost', async (t) => {
  const s = await setup(t), token = await s.pair(), wake = s.phone('wek');
  await new Promise((r) => setTimeout(r, 150));
  const a = await s.device(token), b = await s.device(token);
  assert.equal(a.wek, b.wek); s.device(token, { klaar: b.wek, goed: true });
  assert.equal((await wake).uitslag, 'ok');
});
test('pairing survives a restart; forgetting cuts the device off; wakes are limited', async (t) => {
  const s = await setup(t), token = await s.pair(), s2 = await setup(t, {}, s.dir);
  assert.equal((await s2.device(token, { eerste: true })).status, 200);
  for (let i = 0; i < 6; i++) { const p = s2.device(token), w = s2.phone('wek'); s2.device(token, { klaar: (await p).wek, goed: true }); await w; }
  assert.equal((await s2.phone('wek')).status, 429);
  const poll = s2.device(token); await new Promise((r) => setTimeout(r, 50));
  await s2.phone('vergeet');
  assert.equal((await poll).status, 401); assert.equal((await s2.device(token)).status, 401);
  const s3 = await setup(t, {}, s.dir); assert.equal((await s3.phone('status')).gekoppeld, false);
});
test('the real firmware logic against this server', { skip: !process.env.KASTJE }, async (t) => {
  const s = await setup(t, { wakeMs: 3000 }), udp = dgram.createSocket('udp4'), packets = [];
  udp.on('message', (m) => packets.push(m)); await new Promise((r) => udp.bind(0, '127.0.0.1', r)); t.after(() => udp.close());
  const run = (...a) => { const p = spawn(process.env.KASTJE, [s.port, udp.address().port, ...a].map(String)); p.out = ''; p.stdout.on('data', (d) => { p.out += d; }); p.done = new Promise((r) => p.on('close', () => r(p.out))); t.after(() => p.kill()); return p; };
  assert.equal(await run('koppel', 'AAAA-AAAA').done, 'CODE\n');
  const token = (await run('koppel', (await s.phone('code')).code).done).trim().split(' ')[1];
  const dev = run('draai', token, 50);
  await new Promise((r) => setTimeout(r, 600));
  assert.equal((await s.phone('status')).online, true);
  for (let i = 1; i <= 2; i++) { assert.equal((await s.phone('wek')).uitslag, 'ok'); await new Promise((r) => setTimeout(r, 50)); assert.equal(packets.length, i); }
  assert.equal(packets[0].toString('hex'), 'ff'.repeat(6) + '021122334455'.repeat(16));
  assert.ok(!/VALS|FOUT/.test(dev.out), dev.out);
  await s.phone('vergeet'); assert.match(await dev.done, /NIET_GEKOPPELD\n$/);
});
