// Frame rendering on a virtual clock, rigkit verify against a baseline, and the
// MCP frame tool. Needs `rigkit render --setup` (playwright-core + Chromium);
// skipped without it.
//   node test/render.test.js
'use strict';
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');
const ROOT = path.join(__dirname, '..');
const R = require('../js/lib/render');

if (!R.find('playwright-core', ROOT)) { console.log('render: skipped (run `rigkit render --setup` to test it)'); process.exit(0); }

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'rigkit-render-'));
fs.cpSync(ROOT, tmp, { recursive: true, filter: (f) => !/[/\\](\.git|node_modules|\.rigkit|rigkit-verify|rigkit-baseline)([/\\]|$)/.test(f) });
for (const d of fs.readdirSync(path.join(tmp, 'examples'))) fs.rmSync(path.join(tmp, 'examples', d, 'edits'), { recursive: true, force: true });
const rk = (...a) => execFileSync(process.execPath, [path.join(tmp, 'bin', 'rigkit.js'), ...a], { cwd: tmp, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
const rkStatus = (...a) => { try { rk(...a); return 0; } catch (e) { return e.status; } };

(async () => {
  rk('build', '--only', 'cat');
  // 1. The same frame twice is byte-identical; another frame isn't.
  const s = await R.open({ root: tmp, size: 160 });
  await s.load('cat', path.join(tmp, 'examples/build/cat.rigkit.js'));
  const a = await s.frame('cat', 'wave', 30), b = await s.frame('cat', 'wave', 30), c = await s.frame('cat', 'wave', 120);
  assert.ok(a.equals(b), 'a frame rendered twice differs');
  assert.ok(!a.equals(c));
  const same = await s.compare(a, b), other = await s.compare(a, c);
  assert.strictEqual(same.mismatch, 0);
  assert.ok(other.mismatch > 0.01 && other.diff.length > 100);
  await s.close();

  // 2. verify: save a baseline, pass against it, then catch a change.
  const opts = ['cat', '--states', 'wave,idle', '--every', '80', '--size', '140'];
  rk('verify', ...opts, '--save-baseline');
  assert.ok(fs.existsSync(path.join(tmp, 'rigkit-baseline/cat/wave/f0080.png')));
  assert.strictEqual(rkStatus('verify', ...opts), 0);
  rk('anim', 'cat', 'key', 'wave', 'armR', '--at', '80', '--rot', '-30');
  rk('build', '--only', 'cat');
  assert.strictEqual(rkStatus('verify', ...opts), 1);
  const rep = JSON.parse(fs.readFileSync(path.join(tmp, 'rigkit-verify/report.json'), 'utf8'));
  assert.strictEqual(rep.pass, false);
  const wave = rep.characters[0].states.find((x) => x.state === 'wave');
  const bad = wave.frames.find((f) => f.frame === 80);
  assert.ok(!bad.baseline.pass && bad.baseline.mismatch > 1 && fs.existsSync(path.join(tmp, 'rigkit-verify', bad.baseline.diff)));
  assert.ok(rep.characters[0].states.find((x) => x.state === 'idle').pass);
  assert.ok(fs.existsSync(path.join(tmp, 'rigkit-verify', wave.sheet)) && fs.existsSync(path.join(tmp, 'rigkit-verify/index.html')));

  // 3. MCP: a frame as an image, and verify with the failing sheet attached.
  const M = require(path.join(tmp, 'js/lib/mcp'));
  const core = M.core({ root: tmp, config: path.join(tmp, 'rigkit.config.js') });
  let r = await M.handle(core, { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'rigkit_render_frame', arguments: { character: 'cat', state: 'wave', frame: 30, size: 120 } } });
  const img = r.result.content.find((x) => x.type === 'image');
  assert.ok(img && img.mimeType === 'image/png' && Buffer.from(img.data, 'base64').slice(1, 4).toString() === 'PNG');
  r = await M.handle(core, { jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'rigkit_verify', arguments: { characters: ['cat'], states: 'wave', every: 80, size: 140 } } });
  assert.ok(r.result.content.some((x) => x.type === 'image'), 'the failing sheet is attached');
  assert.match(r.result.content[0].text, /FAIL\s+cat wave/);
  fs.rmSync(tmp, { recursive: true, force: true });
  console.log('render and verify: ok');
})().catch((e) => { console.error(e); fs.rmSync(tmp, { recursive: true, force: true }); process.exit(1); });
