// Waking an agent for the studio's work: the background watch that ends when
// work comes, and the studio starting the person's agent itself (a stand-in
// program here, never the real one): rigkit's tools only, no API keys given,
// one at a time, only from the studio's own page.
'use strict';
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const http = require('http');
const path = require('path');
const { spawn } = require('child_process');
const ROOT = path.join(__dirname, '..'), RK = path.join(ROOT, 'bin', 'rigkit.js');
const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'rigkit-wake-')));
const sleep = (ms) => new Promise((ok) => setTimeout(ok, ms));
const until = async (f, ms = 8000) => { const t = Date.now(); for (;;) { const v = f(); if (v) return v; if (Date.now() - t > ms) throw new Error('timed out: ' + f); await sleep(50); } };
fs.writeFileSync(path.join(tmp, 'rigkit.config.js'), `module.exports = { ...require(${JSON.stringify(path.join(ROOT, 'js/presets/biped'))}), out: 'rigkit-build', characters: [] };\n`);
fs.writeFileSync(path.join(tmp, 'rigkit.project.json'), JSON.stringify({ 'rigkit-project': 1, ai: { mode: 'harness', harness: 'claude' } }));

(async () => {
  const AG = require('../js/lib/agent'), W = require('../js/lib/agentwake'), ST = require('../js/lib/state');
  AG.enable(tmp);
  // 1. On call: the command ends when work comes, naming it; meanwhile the studio knows.
  const w = spawn(process.execPath, [RK, 'agent', 'watch'], { cwd: tmp }); let out = ''; w.stdout.on('data', (d) => { out += d; }); w.stderr.on('data', (d) => { out += d; });
  const ended = new Promise((ok) => w.on('close', ok));
  await until(() => AG.whereIs(tmp).state === 'oncall');
  const t = AG.submit(tmp, 'chat', { prompt: 'x', schema: {}, name: 'n' }, 'Parts: a hat');
  assert.strictEqual(await ended, 0); assert.match(out, /rigkit_agent_tasks.*Parts: a hat/s);
  assert.strictEqual(AG.whereIs(tmp).state, 'oncall', 'called: on its way');
  AG.beat(tmp, 'claude-code'); assert.strictEqual(AG.whereIs(tmp).state, 'active');
  ST.del(tmp, 'agent.oncall'); ST.del(tmp, 'agent.heartbeat');
  assert.deepStrictEqual(await W.watch(tmp, { minutes: 0.0001, every: 10 }).then((l) => l.length), 1, 'work already there: at once');
  AG.stop(tmp, t.id || t); ST.del(tmp, 'agent.oncall');
  assert.deepStrictEqual(await W.watch(tmp, { minutes: 0.001, every: 10 }), []);
  assert.strictEqual(AG.whereIs(tmp).state, 'away');

  // 2. The studio starts it: a stand-in "claude" that writes down what it was given.
  const bin = path.join(tmp, 'bin'); fs.mkdirSync(bin);
  fs.writeFileSync(path.join(bin, 'claude'), `#!${process.execPath}\nrequire('fs').writeFileSync(${JSON.stringify(path.join(tmp, 'got.json'))}, JSON.stringify({ args: process.argv.slice(2), env: Object.keys(process.env), cwd: process.cwd() }));\nsetTimeout(() => { console.log('no work found'); process.exit(0); }, 600);\n`, { mode: 0o755 });
  process.env.PATH = bin + path.delimiter + process.env.PATH;
  Object.assign(process.env, { OPENAI_API_KEY: 'x', ANTHROPIC_API_KEY: 'x', CLAUDECODE: '1', GH_TOKEN: 'x' });
  assert.deepStrictEqual(W.can(tmp), { label: 'Claude Code' });
  const a = W.wake(tmp), b = W.wake(tmp);
  assert.strictEqual(a.state, 'running'); assert.strictEqual(a.at, b.at, 'one at a time');
  const got = await until(() => { try { return JSON.parse(fs.readFileSync(path.join(tmp, 'got.json'), 'utf8')); } catch (e) { return null; } });
  for (const k of ['OPENAI_API_KEY', 'ANTHROPIC_API_KEY', 'CLAUDECODE', 'GH_TOKEN']) assert.ok(!got.env.includes(k), `${k} isn't given to it`);
  assert.ok(got.env.includes('PATH') && got.env.includes('HOME'));
  assert.strictEqual(got.cwd, tmp);
  assert.strictEqual(got.args[got.args.indexOf('--allowedTools') + 1], 'mcp__rigkit');
  assert.ok(got.args.includes('--strict-mcp-config') && !got.args.some((x) => /bypass|dangerously/.test(x)));
  assert.deepStrictEqual(JSON.parse(got.args[got.args.indexOf('--mcp-config') + 1]).mcpServers.rigkit.args.slice(1), ['mcp', tmp]);
  await until(() => W.last(tmp).state === 'ended'); assert.strictEqual(W.last(tmp).said, 'no work found');
  // A project kept as one file: the server is given that file.
  process.env.RIGKIT_PROJECT_FILE = path.join(tmp, 'p.barare');
  assert.deepStrictEqual(JSON.parse(W.command(tmp, 'claude').args[4]).mcpServers.rigkit.args.slice(1), ['mcp', tmp, '--project', path.join(tmp, 'p.barare')]);
  delete process.env.RIGKIT_PROJECT_FILE;
  assert.strictEqual(W.command(tmp, 'other'), null);

  // 3. Over the studio: another site can't start it, its own page can.
  const port = 20000 + (process.pid % 20000);
  const s = spawn(process.execPath, [RK, 'editor', tmp, '--port', String(port)], { cwd: tmp, env: process.env, stdio: 'ignore' });
  const req = (method, p, headers = {}) => new Promise((ok, no) => { const r = http.request({ port, host: '127.0.0.1', path: p, method, headers }, (x) => { let d = ''; x.on('data', (c) => { d += c; }); x.on('end', () => ok({ code: x.statusCode, text: d })); }); r.on('error', no); r.end(method === 'POST' ? '{}' : undefined); });
  try {
    for (let i = 0; ; i++) { try { await req('GET', '/studio/agent'); break; } catch (e) { if (i > 80) throw e; await sleep(100); } }
    assert.strictEqual((await req('POST', '/studio/agent/wake', { Origin: 'https://evil.example', 'Sec-Fetch-Site': 'cross-site' })).code, 403);
    assert.strictEqual((await req('POST', '/studio/agent/wake', { Origin: 'https://evil.example' })).code, 403);
    const r = await req('POST', '/studio/agent/wake', { Origin: `http://127.0.0.1:${port}`, 'Sec-Fetch-Site': 'same-origin' });
    assert.strictEqual(r.code, 200, r.text); assert.strictEqual(JSON.parse(r.text).label, 'Claude Code');
    assert.strictEqual(JSON.parse((await req('GET', '/studio/agent')).text).wake.can.label, 'Claude Code');
    await sleep(900);
  } finally { s.kill(); }
  await sleep(200);
  fs.rmSync(tmp, { recursive: true, force: true });
  console.log('agent wake ok');
  process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
