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

  // 2. verify: with nothing to compare it fails and says so; save a baseline, pass against it, then catch a change.
  const opts = ['cat', '--states', 'wave,idle', '--every', '80', '--size', '140'];
  assert.strictEqual(rkStatus('verify', ...opts), 1);
  const none = JSON.parse(fs.readFileSync(path.join(tmp, 'rigkit-verify/report.json'), 'utf8'));
  assert.ok(none.nothingCompared && !none.pass && /nothing was compared/.test(none.notes[0]));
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
  // A state with no baseline (a new one) fails unless --allow-missing.
  assert.strictEqual(rkStatus('verify', 'cat', '--states', 'idle,walk', '--every', '80', '--size', '140'), 1);
  const nw = JSON.parse(fs.readFileSync(path.join(tmp, 'rigkit-verify/report.json'), 'utf8'));
  assert.strictEqual(nw.characters[0].states.find((x) => x.state === 'walk').missingBaseline, 'all');
  assert.strictEqual(rkStatus('verify', 'cat', '--states', 'idle,walk', '--every', '80', '--size', '140', '--allow-missing'), 0);

  // 3. MCP: a frame as an image, and verify with the failing sheet attached.
  const M = require(path.join(tmp, 'js/lib/mcp'));
  const core = M.core({ root: tmp, config: path.join(tmp, 'rigkit.config.js') });
  let r = await M.handle(core, { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'rigkit_render_frame', arguments: { character: 'cat', state: 'wave', frame: 30, size: 120 } } });
  const img = r.result.content.find((x) => x.type === 'image');
  assert.ok(img && img.mimeType === 'image/png' && Buffer.from(img.data, 'base64').slice(1, 4).toString() === 'PNG');
  r = await M.handle(core, { jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'rigkit_render_frame', arguments: { character: 'cat', state: 'wave', frame: 30, size: 120, inputs: { nope: 1 } } } });
  assert.ok(r.result.isError && /no input "nope"/.test(r.result.content[0].text), JSON.stringify(r.result));
  r = await M.handle(core, { jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'rigkit_verify', arguments: { characters: ['cat'], states: 'wave', every: 80, size: 140 } } });
  assert.ok(r.result.content.some((x) => x.type === 'image'), 'the failing sheet is attached');
  assert.match(r.result.content[0].text, /FAIL\s+cat wave/);
  // 4. The PNG codec (the browserless fallback's pixel work) round-trips.
  const PNG = require('../js/lib/png');
  const px = PNG.decode(a);
  assert.ok(px.width === 160 && px.data.length === px.width * px.height * 4);
  assert.deepStrictEqual(PNG.decode(PNG.encode(px)).data, px.data);

  // 5. The resvg fallback (no browser): rigkit-posed frames, repeatable, labelled as such; verify runs on it.
  if (R.find('@resvg/resvg-js', tmp)) {
    const { load } = require(path.join(tmp, 'js/lib/config'));
    const cfg = load(path.join(tmp, 'rigkit.config.js'));
    const v = await R.open({ root: tmp, size: 160, engine: 'resvg' });
    assert.strictEqual(v.engine, 'resvg'); assert.match(v.label, /no CSS animation, no Rive/);
    await v.load('cat', null, null, { cfg, ch: cfg.characters[0] });
    const x = await v.frame('cat', 'wave', 30), y = await v.frame('cat', 'wave', 30);
    assert.ok(x.equals(y));
    await assert.rejects(v.load('cat', null, '/x.riv', { cfg, ch: cfg.characters[0] }), /SVG only/);
    // Its pose of a frame matches Chromium's within anti-aliasing.
    const ch = await R.open({ root: tmp, size: 160, engine: 'chromium' });
    await ch.load('cat', path.join(tmp, 'examples/build/cat.rigkit.js'));
    const cmp = await v.compare(await ch.frame('cat', 'wave', 30), x, { tolerance: 48 });
    await ch.close();
    assert.ok(cmp.mismatch < 0.05, `resvg vs chromium ${cmp.mismatch}`);
    // A baseline from another renderer is called out.
    assert.strictEqual(rkStatus('verify', 'cat', '--states', 'idle', '--every', '200', '--engine', 'resvg', '--out', path.join(tmp, 'rv')), 1);
    const rr = JSON.parse(fs.readFileSync(path.join(tmp, 'rv/report.json'), 'utf8'));
    assert.strictEqual(rr.renderer.engine, 'resvg');
    assert.ok(rr.notes.some((n) => /rendered by chromium.*this run by resvg/.test(n)), rr.notes.join('\n'));
  } else console.log('render: resvg not set up; its checks skipped');
  // Input overrides (issue #57): the scout's facing picks its view; checked names and values.
  rk('build', '--only', 'scout');
  const cfgS = require(path.join(tmp, 'js/lib/config')).load(path.join(tmp, 'rigkit.config.js'));
  const scout = cfgS.characters.find((c) => c.name === 'scout');
  assert.deepStrictEqual(R.inputsFor(cfgS, scout, 'facing=2'), { facing: 2 });
  assert.throws(() => R.inputsFor(cfgS, scout, 'facing=9'), /picks a view: 0-3 \(0 down, 1 up, 2 side, 3 side mirrored\)/);
  assert.throws(() => R.inputsFor(cfgS, scout, 'nope=1'), /no input "nope" \(facing\)/);
  rk('render', 'scout', '--states', 'idle', '--frames', '0', '--input', 'facing=2', '--out', path.join(tmp, 'rin'));
  rk('render', 'scout', '--states', 'idle', '--frames', '0', '--out', path.join(tmp, 'rin'));
  const fSide = fs.readFileSync(path.join(tmp, 'rin/scout/idle/f0000-facing2.png')), fDown = fs.readFileSync(path.join(tmp, 'rin/scout/idle/f0000.png'));
  assert.ok(!fSide.equals(fDown), 'facing=2 draws another view');
  if (R.find('@resvg/resvg-js', tmp)) assert.ok(/inputs at their defaults/.test((() => { try { rk('render', 'scout', '--states', 'idle', '--frames', '0', '--input', 'facing=1', '--engine', 'resvg', '--out', path.join(tmp, 'rin')); return ''; } catch (e) { return e.stderr; } })()), 'resvg refuses an override');
  fs.rmSync(tmp, { recursive: true, force: true });
  console.log('render and verify: ok');
})().catch((e) => { console.error(e); fs.rmSync(tmp, { recursive: true, force: true }); process.exit(1); });
