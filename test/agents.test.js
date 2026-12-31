'use strict';
// Run: node --test
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs'), os = require('os'), path = require('path');
const { redact, describe, deriveSteps, parsePlan, parseLog, createAgents } = require('../agents');

// Fake values, built from parts so secret scanners stay quiet.
const j = (...a) => a.join('');
const SECRETS = {
  openai: j('sk-', 'proj-abcDEF1234567890abcd'), cutOff: j('sk-', 'ant-a'), github: j('ghp', '_abcdefABCDEF1234567890abcdef123456'),
  aws: j('AKIA', 'ABCDEFGHIJKLMNOP'), google: j('AIza', 'SyA1234567890abcdefghijklmnopqrstu'), jwt: j('eyJ', 'hbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.abc-DEF_123'),
  telegram: j('123456789', ':AAExampleExampleExampleExample12345'), hex: 'deadbeef'.repeat(5), scrypt: j('scrypt', '$aabbcc$ddeeff'), mixed: 'Zx9Qw8Er7Ty6Ui5Op4As3Df2',
};
for (const [name, s] of Object.entries(SECRETS)) test('redacts ' + name, () => { for (const t of [s, `use ${s} now`, `x="${s}"`, `(${s})`]) assert.ok(!redact(t).includes(s), redact(t)); });
test('redacts named values', () => {
  for (const t of ['BRAIN_PASSWORD_HASH=hunter2', 'export API_KEY="hunter2 x"', 'password: hunter2', 'wachtwoord is hunter2', '"token": "hunter2"', 'secret=hunter2', 'https://bob:hunter2@host/x',
    'https://h/x?access_token=hunter2&a=1', 'Authorization: Bearer hunter2', 'Bearer hunter2', 'Cookie: bw_session=hunter2; a=hunter2', '-----BEGIN KEY-----\nhunter2\n-----END KEY-----', '-----BEGIN KEY----- hunter2'])
    assert.ok(!redact(t).includes('hunter2'), `${t} -> ${redact(t)}`);
});
test('redacts mail and phone numbers, keeps normal text', () => {
  assert.ok(!redact('mail bob@example.com or +32 470 12 34 56').match(/example|470/));
  const s = 'Built server.js and checked 390x844 at 17:20, 28 of 30 tests pass.';
  assert.equal(redact(s), s);
});
test('redacts before cutting to length', () => { const s = 'a '.repeat(10) + SECRETS.openai; assert.ok(!redact(s, 28).includes('sk-')); });

const LOG = `17:00:00 user     | kickoff: x | context: password hunter2
17:00:01 tool     | -> terminal(curl -H "X: hunter2" https://hunter2)
17:00:02 result   | terminal ok 1.2s: {"output": "hunter2"}
17:00:03 think    | hunter2
17:00:04 tool     | -> write_file(/home/x/hunter2/app.js)
17:00:05 result   | write_file ok 0.1s: hunter2
17:00:06 tool     | -> web_search(hunter2)
17:00:07 assistant| Done, token=hunter2
`;
test('tool arguments, output, thoughts and context never come through', () => {
  const out = JSON.stringify(parseLog(LOG, Date.now()));
  assert.ok(!out.includes('hunter2'), out);
  assert.match(out, /Wrote app\.js/);
  assert.ok(!describe('read_file', '/x/.env')[1].includes('env'));
});
test('derived steps', () => {
  const s = deriveSteps([{ phase: 'read' }, { phase: 'build' }], 'running');
  assert.deepEqual(s.map((x) => x.state), ['done', 'done', 'active', 'todo', 'todo']);
  assert.ok(deriveSteps([{ phase: 'build' }], 'done').every((x) => x.state === 'done'));
});
test('plan files', () => {
  assert.deepEqual(parsePlan('# My goal\n- [x] One\n- [~] Two\n- [ ] Three', false).steps.map((s) => s.state), ['done', 'active', 'todo']);
  const p = parsePlan(JSON.stringify({ goal: 'G', steps: [{ title: 'key: hunter2', status: 'done' }, 'B'] }), true);
  assert.ok(!JSON.stringify(p).includes('hunter2'));
});
test('api: no traversal, no symlinks, plan matched by goal', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'agents-'));
  const d = path.join(home, 'cache/delegation/live/deleg_abc'); fs.mkdirSync(d, { recursive: true }); fs.mkdirSync(path.join(home, 'agent-plans'));
  fs.writeFileSync(path.join(home, 'secret'), '17:00:00 assistant| TOPSECRET');
  const p2 = (n) => String(n).padStart(2, '0'), n = new Date();
  fs.writeFileSync(path.join(d, 'manifest.json'), JSON.stringify({ started: `${n.getFullYear()}-${p2(n.getMonth() + 1)}-${p2(n.getDate())} ${p2(n.getHours())}:${p2(n.getMinutes())}:00`, model: 'm', tasks: [{ index: 0, goal: 'Do it', log: '/etc/passwd', status: 'running' }, { index: '../../../secret', goal: 'x' }, { index: 1, goal: 'y' }] }));
  fs.writeFileSync(path.join(d, 'task-0.log'), LOG);
  fs.symlinkSync(path.join(home, 'secret'), path.join(d, 'task-1.log'));
  fs.writeFileSync(path.join(home, 'agent-plans/a.json'), JSON.stringify({ goal: 'do  it', steps: [{ title: 'Alpha', status: 'done' }, 'Beta'] }));
  let out; const a = createAgents({ home, bad: (m) => new Error(m), sendJson: (r, s, o) => { out = o; } });
  a.handle({ method: 'GET' }, {}, new URL('http://x/api/agents?v=../../etc/passwd'));
  const s = JSON.stringify(out);
  assert.equal(out.live.length, 2);
  assert.ok(!/TOPSECRET|hunter2|passwd/.test(s), s);
  const x = out.live.find((y) => y.id === 'deleg_abc-0');
  assert.ok(x.planned); assert.equal(x.done, 1); assert.equal(x.total, 2);
  a.handle({ method: 'GET' }, {}, new URL(`http://x/api/agents?v=${out.v}&p=${out.p}`));
  assert.ok(!out.live && !out.past, 'unchanged lists are not sent again');
  assert.throws(() => a.handle({ method: 'POST' }, {}, new URL('http://x/api/agents')));
  fs.rmSync(home, { recursive: true });
});
