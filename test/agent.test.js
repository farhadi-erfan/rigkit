// The harness bridge: the studio's AI work as tasks for an agent connected
// through rigkit mcp, and the fallback to keys without one.
//   node test/agent.test.js
'use strict';
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');
const ROOT = path.join(__dirname, '..');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'rigkit-agent-'));
fs.cpSync(ROOT, tmp, { recursive: true, filter: (f) => !/[/\\](\.git|node_modules|\.rigkit)([/\\]|$)/.test(f) });
const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

function client() {
  const p = spawn(process.execPath, [path.join(tmp, 'bin', 'rigkit.js'), 'mcp', tmp], { stdio: ['pipe', 'pipe', 'ignore'] });
  let buf = '', id = 0; const waiting = new Map();
  p.stdout.on('data', (d) => { buf += d; let i; while ((i = buf.indexOf('\n')) >= 0) { const m = JSON.parse(buf.slice(0, i)); buf = buf.slice(i + 1); waiting.get(m.id)(m); waiting.delete(m.id); } });
  const req = (method, params) => new Promise((ok) => { const k = ++id; waiting.set(k, ok); p.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: k, method, params }) + '\n'); });
  return { req, call: async (name, args) => { const r = (await req('tools/call', { name, arguments: args })).result; return { ...r, json: (() => { try { return JSON.parse(r.content[0].text); } catch (e) { return null; } })() }; }, close: () => p.stdin.end() };
}
const sleep = (ms) => new Promise((ok) => setTimeout(ok, ms));

(async () => {
  const AG = require(path.join(tmp, 'js/lib/agent'));
  // 1. The task lifecycle, and a task nobody claims.
  const id = AG.submit(tmp, 'chat', { prompt: 'p', schema: {} }, 'unit');
  assert.strictEqual(AG.list(tmp)[0].id, id);
  AG.claim(tmp, id, 'tester'); AG.progress(tmp, id, 'thinking');
  assert.throws(() => AG.claim(tmp, id, 'other'));
  AG.complete(tmp, id, { json: { ok: 1 } });
  assert.deepStrictEqual(await AG.wait(tmp, id), { json: { ok: 1 } });
  // An answer the studio can't use is refused to the agent, and the task stays its own.
  const bad = AG.submit(tmp, 'chat', { prompt: 'p', schema: { required: ['reply'] } }, 'bad answers');
  AG.claim(tmp, bad, 'tester');
  assert.throws(() => AG.complete(tmp, bad, undefined), /result must be an object/);
  assert.throws(() => AG.complete(tmp, bad, { json: 'not json' }), /isn't valid JSON/);
  assert.throws(() => AG.complete(tmp, bad, { json: [1] }), /JSON object/);
  assert.throws(() => AG.complete(tmp, bad, { json: { other: 1 } }), /missing reply/);
  assert.strictEqual(AG.get(tmp, bad).state, 'claimed');
  AG.complete(tmp, bad, { json: JSON.stringify({ reply: 'ok' }) }); // a string of the object is parsed
  assert.deepStrictEqual(AG.get(tmp, bad).result.json, { reply: 'ok' });
  const lonely = AG.submit(tmp, 'chat', {}, 'nobody');
  await assert.rejects(AG.wait(tmp, lonely, { claimMs: 200, every: 50 }), /didn't pick the task up/);
  assert.strictEqual(AG.get(tmp, lonely).state, 'cancelled');
  assert.throws(() => AG.get(tmp, '../../etc/passwd'));
  // One claim wins; the result is capped; the studio's start expires leftovers.
  const race = AG.submit(tmp, 'chat', {}, 'race');
  AG.claim(tmp, race, 'a');
  assert.throws(() => AG.claim(tmp, race, 'b'), /claimed/);
  assert.throws(() => AG.complete(tmp, race, { images: new Array(9).fill({ data: '' }) }), /at most 8/);
  const left = AG.submit(tmp, 'chat', {}, 'left over');
  AG.enable(tmp);
  assert.strictEqual(AG.get(tmp, left).state, 'expired');

  // 2. The studio with an agent connected over stdio MCP.
  const { serve } = require(path.join(tmp, 'js/lib/serve'));
  const log = console.log; console.log = () => {};
  const s = serve({ root: tmp, out: '', port: 0, page: 'editor/studio.html', config: path.join(tmp, 'rigkit.config.js') });
  await new Promise((ok) => s.on('listening', ok));
  console.log = log;
  const B = `http://127.0.0.1:${s.address().port}`;
  const ai = async () => (await (await fetch(`${B}/studio/ai`)).json()).chat;
  fs.rmSync(path.join(tmp, '.rigkit'), { recursive: true, force: true });
  assert.notStrictEqual((await ai()).kind, 'agent'); // no agent yet: the keys (as today)
  const c = client();
  await c.req('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'Test Agent', version: '1' } });
  const st = await ai();
  assert.strictEqual(st.kind, 'agent'); assert.strictEqual(st.client, 'Test Agent');
  assert.strictEqual((await (await fetch(`${B}/studio/agent`)).json()).connected.client, 'Test Agent');

  // The Animate assistant: the studio's request waits while the agent claims and answers.
  const asked = fetch(`${B}/studio/cat/assist`, { method: 'POST', body: JSON.stringify({ message: 'bigger wave', state: 'wave' }) }).then((r) => r.json());
  let task = null;
  for (let i = 0; i < 40 && !task; i++) { const t = (await c.call('rigkit_agent_tasks', {})).json; task = t && t[0]; if (!task) await sleep(100); }
  assert.ok(task && task.kind === 'chat' && task.input.prompt.includes('bigger wave') && task.input.schema.properties.states);
  await c.call('rigkit_agent_claim', { id: task.id });
  // No result: refused with the reason (the call that used to finish it with nothing).
  const none = await c.call('rigkit_agent_complete', { id: task.id });
  assert.ok(none.isError); assert.match(none.content[0].text, /result must be an object/);
  await c.call('rigkit_agent_progress', { id: task.id, message: 'reading the wave' });
  const shown = (await (await fetch(`${B}/studio/agent`)).json()).tasks.find((t) => t.id === task.id);
  assert.strictEqual(shown.state, 'claimed'); assert.strictEqual(shown.progress, 'reading the wave');
  await c.call('rigkit_agent_complete', { id: task.id, json: { reply: 'From the agent.', states: [{ name: 'wave', existing: true, view: '', expressions: [], frames: 0, loop: true, channels: [{ part: 'armR', channel: 'rot', keys: [{ t: 0, v: -100, ease: 'inout' }, { t: 1, v: -100, ease: 'inout' }] }] }], inputs: [] } });
  const ans = await asked;
  assert.strictEqual(ans.reply, 'From the agent.');
  assert.ok(ans.poses.wave.parts.armR.rot);

  // Generate: images come back as base64 and land as a generation.
  const gen = fetch(`${B}/source/examples%2Fcat/generate`, { method: 'POST', body: JSON.stringify({ prompt: 'a cat', count: 1, provider: 'agent' }) }).then((r) => r.json());
  task = null;
  for (let i = 0; i < 40 && !task; i++) { const t = (await c.call('rigkit_agent_tasks', {})).json; task = t && t.find((x) => x.kind === 'images'); if (!task) await sleep(100); }
  assert.ok(task && task.input.count === 1);
  await c.call('rigkit_agent_claim', { id: task.id });
  await c.call('rigkit_agent_complete', { id: task.id, result: { images: [{ data: PNG, mime: 'image/png' }] } });
  const g = await gen;
  const last = g.generations[g.generations.length - 1];
  assert.strictEqual(last.provider, 'agent'); assert.strictEqual(last.files.length, 1);
  assert.ok(fs.existsSync(path.join(tmp, 'examples/cat', last.files[0])));

  // A task the agent gives up: the studio reports it.
  const failed = fetch(`${B}/studio/cat/assist`, { method: 'POST', body: JSON.stringify({ message: 'x', state: 'wave' }) });
  task = null;
  for (let i = 0; i < 40 && !task; i++) { const t = (await c.call('rigkit_agent_tasks', {})).json; task = t && t[0]; if (!task) await sleep(100); }
  await c.call('rigkit_agent_fail', { id: task.id, error: 'not today' });
  const fr = await failed;
  assert.strictEqual(fr.status, 400); assert.match(await fr.text(), /couldn't do it: not today/);

  // The agent goes quiet while the page still thinks it's there: no silent paid call (409, with the fallback named).
  const hbf = path.join(tmp, '.rigkit/agent/heartbeat.json');
  const saved = fs.readFileSync(hbf, 'utf8');
  fs.writeFileSync(hbf, JSON.stringify({ at: Date.now() - 60000, client: 'Test Agent' }));
  const gone = await fetch(`${B}/studio/cat/assist`, { method: 'POST', body: JSON.stringify({ message: 'x', state: 'wave', expect: 'agent' }) });
  assert.strictEqual(gone.status, 409);
  const gj = await gone.json();
  assert.match(gj.error, /went away/); assert.ok(gj.fallback);
  for (const u of ['/studio/cat/parts-assist', '/studio/behavior/assist']) {
    const r2 = await fetch(`${B}${u}`, { method: 'POST', body: JSON.stringify({ id: 'cat', message: 'x', view: 'front', expect: 'agent' }) });
    assert.strictEqual(r2.status, 409, u);
  }
  fs.writeFileSync(hbf, saved);

  // 3. The agent goes quiet: back to the keys.
  c.close();
  const hb = path.join(tmp, '.rigkit/agent/heartbeat.json');
  fs.writeFileSync(hb, JSON.stringify({ at: Date.now() - 60000, client: 'Test Agent' }));
  assert.notStrictEqual((await ai()).kind, 'agent');
  s.close();
  fs.rmSync(tmp, { recursive: true, force: true });
  console.log('agent bridge: ok');
  process.exit(0);
})().catch((e) => { console.error(e); fs.rmSync(tmp, { recursive: true, force: true }); process.exit(1); });
