// rigkit as an MCP server: stdio, HTTP with a bearer token, the studio's /mcp,
// and live events reaching an open studio. Runs on a temporary copy of the repo.
//   node test/mcp.test.js
'use strict';
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');
require('../js/lib/mcp'); // fails here, not as a hung server, if the module doesn't load
const ROOT = path.join(__dirname, '..');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'rigkit-mcp-'));
fs.cpSync(ROOT, tmp, { recursive: true, filter: (f) => !/[/\\](\.git|node_modules)([/\\]|$)/.test(f) });
for (const d of fs.readdirSync(path.join(tmp, 'examples'))) fs.rmSync(path.join(tmp, 'examples', d, 'edits'), { recursive: true, force: true });

// A stdio MCP client.
function client() {
  const p = spawn(process.execPath, [path.join(tmp, 'bin', 'rigkit.js'), 'mcp', tmp], { stdio: ['pipe', 'pipe', 'pipe'] });
  let buf = '', id = 0; const waiting = new Map();
  p.stdout.on('data', (d) => { buf += d; let i; while ((i = buf.indexOf('\n')) >= 0) { const m = JSON.parse(buf.slice(0, i)); buf = buf.slice(i + 1); waiting.get(m.id)(m); waiting.delete(m.id); } });
  return {
    req: (method, params) => new Promise((ok) => { const k = ++id; waiting.set(k, ok); p.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: k, method, params }) + '\n'); }),
    note: (method) => p.stdin.write(JSON.stringify({ jsonrpc: '2.0', method }) + '\n'),
    call: async function (name, args) { const r = await this.req('tools/call', { name, arguments: args }); return r.result; },
    close: () => p.stdin.end(),
  };
}

(async () => {
  // 1. stdio
  const c = client();
  const init = await c.req('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'test', version: '1' } });
  assert.strictEqual(init.result.protocolVersion, '2025-06-18');
  assert.strictEqual(init.result.serverInfo.name, 'rigkit');
  c.note('notifications/initialized');
  const tools = (await c.req('tools/list')).result.tools.map((t) => t.name);
  for (const t of ['rigkit_characters', 'rigkit_status', 'rigkit_build', 'rigkit_rig', 'rigkit_parts', 'rigkit_anim', 'rigkit_behavior']) assert.ok(tools.includes(t), t);
  let r = await c.call('rigkit_characters', {});
  assert.deepStrictEqual(JSON.parse(r.content[0].text).map((x) => x.name), ['cat', 'mouse', 'scout', 'chest']);
  r = await c.call('rigkit_parts', { character: 'cat', args: ['list', '--view', 'front', '--json'] });
  assert.ok(!r.isError && JSON.parse(r.content[0].text).views.front.name === 'rig');
  r = await c.call('rigkit_anim', { character: 'cat', args: ['key', 'wave', 'armR', '--at', '30', '--rot', '-150'] });
  assert.ok(!r.isError, r.content[0].text);
  const poses = JSON.parse(fs.readFileSync(path.join(tmp, 'examples/cat/edits/poses.json'), 'utf8'));
  assert.strictEqual(poses.wave.parts.armR.rot.find((k) => Math.abs(k.t - 0.125) < 1e-6).v, -150); // the same file a CLI or studio edit writes
  r = await c.call('rigkit_rig', { character: 'cat', args: ['pivot', 'tail', '20', '100'] });
  assert.ok(!r.isError, r.content[0].text);
  r = await c.call('rigkit_behavior', { target: 'cat', args: ['run', '--events', 'shake@1000', '--seed', '1', '--for', '3000', '--json'] });
  assert.ok(JSON.parse(r.content[0].text).trace.some((x) => x.node === 'scared'));
  r = await c.call('rigkit_parts', { character: 'cat', args: ['rename', 'nope', 'x'] });
  assert.ok(r.isError && /no part "nope"/.test(r.content[0].text));
  r = await c.call('rigkit_status', {});
  assert.strictEqual(JSON.parse(r.content[0].text).ok, false); // the edits make the art stale
  r = await c.call('rigkit_build', { character: 'cat' });
  assert.ok(!r.isError, r.content[0].text);
  // rigkit_gait: the default, a character filter, and a state filter (issue #58).
  r = await c.call('rigkit_gait', {});
  assert.ok(!r.isError, r.content[0].text);
  const all = JSON.parse(r.content[0].text.slice(r.content[0].text.indexOf('\n\n[') + 2));
  assert.ok(all.length > 1);
  r = await c.call('rigkit_gait', { characters: ['scout'], states: ['walk'] });
  assert.ok(!r.isError, r.content[0].text);
  const one = JSON.parse(r.content[0].text.slice(r.content[0].text.indexOf('\n\n[') + 2));
  assert.deepStrictEqual(one.map((x) => x.character), ['scout']);
  r = await c.call('rigkit_gait', { characters: ['nobody'] });
  assert.ok(r.isError && /no character "nobody"/.test(r.content[0].text), r.content[0].text);
  assert.ok(one[0].info.every((i) => !/\brun\b/.test(i)), 'only walk measured');
  const bad = await c.req('tools/call', { name: 'nope', arguments: {} });
  assert.ok(bad.error);
  c.close();

  // 2. HTTP: a token is required; a wrong one is refused; a browser origin is refused.
  const M = require(path.join(tmp, 'js/lib/mcp'));
  assert.throws(() => M.httpHandler({ root: tmp, config: path.join(tmp, 'rigkit.config.js'), token: 'short' }));
  const TOKEN = 'test-token-0123456789abcdef';
  const err = console.error; console.error = () => {}; const wr = process.stderr.write.bind(process.stderr); process.stderr.write = () => true;
  const hs = M.http({ root: tmp, config: path.join(tmp, 'rigkit.config.js'), port: 0, token: TOKEN, base: '/admin-rigkit' });
  await new Promise((ok) => hs.on('listening', ok));
  process.stderr.write = wr; console.error = err;
  const url = `http://127.0.0.1:${hs.address().port}/admin-rigkit/mcp`;
  const post = (body, headers = {}) => fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream', ...headers }, body: JSON.stringify(body) });
  assert.strictEqual((await post({ jsonrpc: '2.0', id: 1, method: 'ping' })).status, 401);
  assert.strictEqual((await post({ jsonrpc: '2.0', id: 1, method: 'ping' }, { Authorization: 'Bearer wrong-token-0123456789ab' })).status, 401);
  assert.strictEqual((await post({ jsonrpc: '2.0', id: 1, method: 'ping' }, { Authorization: `Bearer ${TOKEN}`, Origin: 'https://evil.example' })).status, 403);
  let hr = await post({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'rigkit_anim', arguments: { character: 'cat', args: ['states', '--json'] } } }, { Authorization: `Bearer ${TOKEN}` });
  assert.strictEqual(hr.status, 200);
  assert.ok(JSON.parse((await hr.json()).result.content[0].text).some((s) => s.name === 'wave'));
  assert.strictEqual((await post({ jsonrpc: '2.0', method: 'notifications/initialized' }, { Authorization: `Bearer ${TOKEN}` })).status, 202);
  // A body over the cap is refused (after the token, before parsing).
  const big = await fetch(url, { method: 'POST', headers: { Authorization: `Bearer ${TOKEN}`, 'Content-Type': 'application/json' }, body: 'x'.repeat(2e6) }).then((r) => r.status).catch(() => 413);
  assert.strictEqual(big, 413);
  // rigkit_build only takes a character the config names (not a flag).
  hr = await post({ jsonrpc: '2.0', id: 9, method: 'tools/call', params: { name: 'rigkit_build', arguments: { character: '--rive' } } }, { Authorization: `Bearer ${TOKEN}` });
  { const j = await hr.json(); assert.ok(j.result.isError && /no character "--rive"/.test(j.result.content[0].text), JSON.stringify(j)); }
  hs.close();

  // 3. The studio's server with --mcp, and its live events.
  const { serve } = require(path.join(tmp, 'js/lib/serve'));
  const log = console.log; console.log = () => {};
  const ss = serve({ root: tmp, out: '', port: 0, page: 'editor/studio.html', config: path.join(tmp, 'rigkit.config.js'), base: '/admin-rigkit', mcp: { token: TOKEN } });
  await new Promise((ok) => ss.on('listening', ok));
  console.log = log;
  const base = `http://127.0.0.1:${ss.address().port}/admin-rigkit`;
  // Listen for live events, then edit through the studio's /mcp.
  const ac = new AbortController();
  const ev = await fetch(`${base}/studio/events`, { signal: ac.signal });
  const reader = ev.body.getReader();
  const got = (async () => { let t = ''; for (;;) { const { value, done } = await reader.read(); if (done) return t; t += Buffer.from(value).toString(); if (t.includes('"files"')) return t; } })();
  await new Promise((ok) => setTimeout(ok, 1200));
  hr = await fetch(`${base}/mcp`, { method: 'POST', headers: { Authorization: `Bearer ${TOKEN}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'rigkit_parts', arguments: { character: 'cat', args: ['move', 'tail', '--dx', '5'] } } }) });
  assert.ok(!(await hr.json()).result.isError);
  const text = await Promise.race([got, new Promise((_, no) => setTimeout(() => no(new Error('no live event within 4s')), 4000))]);
  assert.ok(/examples\/cat\/edits\/parts\.json/.test(text), text);
  assert.ok(/"agent":\{"paused":false/.test(text), 'the stream starts with the agent\'s state');
  ac.abort();
  assert.strictEqual((await fetch(`${base}/mcp`, { method: 'POST', body: '{}' })).status, 401);
  ss.close();
  fs.rmSync(tmp, { recursive: true, force: true });
  console.log('mcp: ok');
  process.exit(0);
})().catch((e) => { console.error(e); fs.rmSync(tmp, { recursive: true, force: true }); process.exit(1); });
