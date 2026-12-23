// "My agent" projects: the studio's work waits for the agent between its turns
// (never a quiet paid call), the agent can wait for work, and the person can
// still choose the keys for one message.
//   node test/agentwait.test.js
'use strict';
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');
const ROOT = path.join(__dirname, '..');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'rigkit-agentwait-'));
fs.cpSync(ROOT, tmp, { recursive: true, filter: (f) => !/[/\\](\.git|node_modules|\.rigkit)([/\\]|$)/.test(f) });
const sleep = (ms) => new Promise((ok) => setTimeout(ok, ms));

(async () => {
  const AG = require(path.join(tmp, 'js/lib/agent'));
  const A = require(path.join(tmp, 'js/lib/assistant'));
  const P = require(path.join(tmp, 'js/lib/project'));
  process.env.OPENAI_API_KEY = 'sk-test-not-used';
  AG.enable(tmp);
  const setMode = (mode) => { const f = path.join(tmp, 'rigkit.project.json'); const j = fs.existsSync(f) ? JSON.parse(fs.readFileSync(f, 'utf8')) : { 'rigkit-project': 1 }; j.ai = { ...(j.ai || {}), mode }; fs.writeFileSync(f, JSON.stringify(j)); };
  const agentDir = path.join(tmp, '.rigkit', 'agent');
  const clear = () => { for (const f of ['heartbeat.json', 'presence.json']) fs.rmSync(path.join(agentDir, f), { force: true }); };

  // 1. Keys mode with no agent: the keys, as before.
  setMode('keys'); clear();
  assert.strictEqual(A.settings().kind, 'provider');
  // 2. "My agent" with no agent running: still the agent (the work waits), never the keys.
  setMode('harness'); clear();
  assert.strictEqual(P.aiOf(tmp).mode, 'harness');
  let s = A.settings();
  assert.strictEqual(s.kind, 'agent'); assert.strictEqual(s.where, 'away');
  // Its session open but between turns: idle.
  AG.present(tmp, 'claude-code');
  s = A.settings(); assert.strictEqual(s.kind, 'agent'); assert.strictEqual(s.where, 'idle'); assert.strictEqual(s.client, 'claude-code');
  // Taking a turn: active.
  AG.beat(tmp, 'claude-code');
  assert.strictEqual(A.settings().where, 'active');
  // The person chose the keys for one message.
  assert.strictEqual(A.withUse('keys', () => A.settings()).kind, 'provider');
  assert.ok(AG.reachable(tmp));
  // 3. A task nobody claims in 30 s is NOT cancelled in a "my agent" project.
  clear();
  const id = AG.submit(tmp, 'chat', { prompt: 'p', schema: {} }, 'unit');
  let settled = false;
  const w = AG.wait(tmp, id, { every: 50 }).then((r) => { settled = r; }, (e) => { settled = e; });
  await sleep(300);
  assert.strictEqual(settled, false, 'still waiting');
  // The agent wakes, waits for work, and gets the task at once.
  const t0 = Date.now();
  const open = await AG.waitWork(tmp, 30, 'claude-code');
  assert.ok(Date.now() - t0 < 3000, 'answers as soon as there is work');
  assert.deepStrictEqual(open.map((t) => t.id), [id]);
  assert.strictEqual(AG.whereIs(tmp).state, 'active', 'waiting counts as connected');
  AG.claim(tmp, id, 'claude-code'); AG.complete(tmp, id, { json: { ok: 1 } });
  await w;
  assert.deepStrictEqual(settled.json, { ok: 1 });
  // With nothing to do it comes back empty after its time.
  assert.deepStrictEqual(await AG.waitWork(tmp, 1, 'claude-code'), []);
  // 4. The person stops waiting (or picks the keys): the task is cancelled with that reason.
  const id2 = AG.submit(tmp, 'chat', { prompt: 'p', schema: {} }, 'unit');
  const w2 = AG.wait(tmp, id2, { every: 50 }).then(() => 'done', (e) => e.message);
  AG.stop(tmp, id2);
  assert.match(await w2, /stopped waiting/);

  // 5. Over MCP: the wait tool, and a running server marks the session present.
  clear();
  const p = spawn(process.execPath, [path.join(tmp, 'bin', 'rigkit.js'), 'mcp', tmp], { stdio: ['pipe', 'pipe', 'ignore'] });
  let buf = '', n = 0; const waiting = new Map();
  p.stdout.on('data', (d) => { buf += d; let i; while ((i = buf.indexOf('\n')) >= 0) { const m = JSON.parse(buf.slice(0, i)); buf = buf.slice(i + 1); waiting.get(m.id)(m); waiting.delete(m.id); } });
  const req = (method, params) => new Promise((ok) => { const k = ++n; waiting.set(k, ok); p.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: k, method, params }) + '\n'); });
  await req('initialize', { protocolVersion: '2025-06-18', clientInfo: { name: 'claude-code' } });
  const tools = (await req('tools/list')).result.tools.map((t) => t.name);
  assert.ok(tools.includes('rigkit_agent_wait'));
  await sleep(200);
  assert.ok(AG.presence(tmp), 'the session is present while its server runs');
  const later = setTimeout(() => AG.submit(tmp, 'chat', { prompt: 'q', schema: {} }, 'later'), 1200);
  const r = (await req('tools/call', { name: 'rigkit_agent_wait', arguments: { seconds: 20 } })).result;
  clearTimeout(later);
  assert.ok(!r.isError, r.content[0].text);
  assert.strictEqual(JSON.parse(r.content[0].text)[0].title, 'later');
  // Waiting isn't editing: the studio doesn't show the agent working.
  assert.strictEqual(require(path.join(tmp, 'js/lib/agentlive')).status(tmp).working, false);
  p.kill();
  fs.rmSync(tmp, { recursive: true, force: true });
  console.log('agentwait: ok');
})().catch((e) => { console.error(e); process.exit(1); });
