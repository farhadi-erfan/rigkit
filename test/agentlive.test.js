// An agent and a person on one project (agentlive.js): the MCP records calls,
// a pause from the studio holds edits (not reads), and after the resume the
// agent's next answer says what the person changed.
'use strict';
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const ROOT = path.join(__dirname, '..');
const L = require('../js/lib/agentlive');

assert.strictEqual(L.isWrite('rigkit_anim', { args: ['key', 'walk', 'x'] }), true);
assert.strictEqual(L.isWrite('rigkit_anim', { args: ['show', 'walk'] }), false);
assert.strictEqual(L.isWrite('rigkit_anim', { args: ['from-mocap', 'a.bvh'] }), false);
assert.strictEqual(L.isWrite('rigkit_source', { step: 'status' }), false, 'reading the gallery is allowed while paused');
assert.strictEqual(L.isWrite('rigkit_source', { args: ['status'] }), false);
assert.strictEqual(L.isWrite('rigkit_source', {}), false);
assert.strictEqual(L.isWrite('rigkit_source', { step: 'choose', pick: 'g1:1' }), true);
assert.strictEqual(L.isWrite('rigkit_source', { args: ['import', 'x.png'] }), true);
assert.strictEqual(L.isWrite('rigkit_anim', { args: ['from-mocap', 'a.bvh', '--apply'] }), true);
assert.strictEqual(L.isWrite('rigkit_rig', { args: ['view', 'list'] }), false);
assert.strictEqual(L.isWrite('rigkit_rig', { args: ['view', 'add', 'dr'] }), true);
assert.strictEqual(L.isWrite('rigkit_rig', {}), false);
assert.strictEqual(L.isWrite('rigkit_status', {}), false);
assert.strictEqual(L.isWrite('rigkit_mocap', { query: 'walk' }), false);

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'rigkit-live-'));
fs.cpSync(ROOT, tmp, { recursive: true, filter: (f) => !/[/\\](\.git|node_modules|\.rigkit|rigkit-verify|rigkit-render)([/\\]|$)/.test(f) });
for (const d of fs.readdirSync(path.join(tmp, 'examples'))) fs.rmSync(path.join(tmp, 'examples', d, 'edits'), { recursive: true, force: true });
const M = require(path.join(tmp, 'js/lib/mcp'));
const LL = require(path.join(tmp, 'js/lib/agentlive'));
const core = M.core({ root: tmp, config: path.join(tmp, 'rigkit.config.js') });
let id = 0;
const call = async (name, args) => (await M.handle(core, { jsonrpc: '2.0', id: ++id, method: 'tools/call', params: { name, arguments: args } })).result;
(async () => {
  // Reads (and the bridge's task polling) don't count as working on the project.
  await call('rigkit_agent_tasks', {});
  await call('rigkit_anim', { character: 'scout', args: ['show', 'walk'] });
  assert.ok(!LL.status(tmp).working, 'reads don\'t lock the studio');
  let r = await call('rigkit_anim', { character: 'scout', args: ['key', 'walk', 'sEyes', '--at', '5', '--x', '1'] });
  assert.ok(!r.isError, r.content[0].text);
  let st = LL.status(tmp);
  assert.ok(st.working && !st.paused && st.last.tool === 'rigkit_anim' && st.last.character === 'scout' && st.last.write && st.last.args[1] === 'walk');
  // Paused: edits wait, reads go through.
  LL.setPaused(tmp, true, path.join(tmp, 'rigkit.config.js'));
  r = await call('rigkit_anim', { character: 'scout', args: ['key', 'walk', 'sEyes', '--at', '10', '--x', '2'] });
  assert.ok(r.isError && /paused/.test(r.content[0].text), r.content[0].text);
  assert.ok(!/"t": 0\.25/.test(JSON.stringify((await call('rigkit_anim', { character: 'scout', args: ['show', 'walk', '--json'] })).content[0].text)));
  r = await call('rigkit_status', {});
  assert.ok(!r.isError);
  // The person edits meanwhile, then resumes: the next answer says what changed, once.
  await new Promise((ok) => setTimeout(ok, 20));
  const pf = path.join(tmp, 'examples/scout/edits/poses.json');
  fs.utimesSync(pf, new Date(Date.now() + 2000), new Date(Date.now() + 2000));
  LL.setPaused(tmp, false, path.join(tmp, 'rigkit.config.js'));
  r = await call('rigkit_anim', { character: 'scout', args: ['key', 'walk', 'sEyes', '--at', '10', '--x', '2'] });
  assert.ok(!r.isError && /paused you in the studio for .* and changed examples\/scout\/edits\/poses\.json\. /.test(r.content[0].text), r.content[0].text);
  r = await call('rigkit_anim', { character: 'scout', args: ['key', 'walk', 'sEyes', '--at', '15', '--x', '3'] });
  assert.ok(!/paused you/.test(r.content[0].text), 'told once');
  fs.rmSync(tmp, { recursive: true, force: true });
  console.log('agent live: ok');
})().catch((e) => { console.error(e); fs.rmSync(tmp, { recursive: true, force: true }); process.exit(1); });
