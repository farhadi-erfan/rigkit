// The studio's motion library: the view picked from the motion, keys returned
// without saving (the preview), and ground kept when a proposal is applied.
'use strict';
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const ROOT = path.join(__dirname, '..');
const M = require('../js/lib/mocap');
const L = require('../js/lib/mocaplib');
const OPS = require('../js/lib/ops');
const view = (id) => { const { file } = L.resolve(id, ROOT, { say: () => {} }); const t = fs.mkdtempSync(path.join(os.tmpdir(), 'rigkit-lib-')); try { return M.detectView(M.load(file, t, {})); } finally { fs.rmSync(t, { recursive: true, force: true }); } };
for (const id of ['walk', 'run', 'kick', 'march']) assert.strictEqual(view(id).view, 'side', id);
for (const id of ['wave', 'cartwheel', 'jump-sideways']) assert.strictEqual(view(id).view, 'front', id);
assert.match(view('cartwheel').why, /sideways/);

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'rigkit-lib-'));
fs.cpSync(ROOT, tmp, { recursive: true, filter: (f) => !/[/\\](\.git|node_modules|\.rigkit|rigkit-verify|rigkit-render)([/\\]|$)/.test(f) });
const CLI = require('../js/lib/cli');
const cfg = ['--config', path.join(tmp, 'rigkit.config.js')];
const poses = path.join(tmp, 'examples', 'scout', 'edits', 'poses.json');
const before = fs.existsSync(poses) ? fs.readFileSync(poses, 'utf8') : null;
let out = ''; const log = console.log; console.log = (s) => { out += s; };
try { CLI.animCmd(['scout', 'from-mocap', 'cartwheel', '--view', 'auto', '--keys', '--json', ...cfg]); } finally { console.log = log; }
const r = JSON.parse(out);
assert.strictEqual(r.detected.view, 'front');
assert.ok(r.keys && Object.keys(r.keys).length >= 4, 'keys returned');
assert.strictEqual(r.loop, false, 'a library action plays once');
assert.strictEqual(fs.existsSync(poses) ? fs.readFileSync(poses, 'utf8') : null, before, 'a preview writes nothing');
assert.strictEqual(OPS.mergeAnim({ poses: {} }, { poses: { hop: { frames: 10, ground: 12.5, parts: {} } } }).poses.hop.ground, 12.5);
// One list: every shipped clip measured, CMU's catalogue added, each with a category.
const all = L.all();
assert.ok(all.length > 2000, 'shipped + CMU');
assert.ok(all.filter((c) => c.shipped).every((c) => c.measured && ['side', 'front'].includes(c.view)), 'shipped views measured (rigkit mocap measure)');
assert.ok(all.every((c) => L.CATEGORY_NAMES.includes(c.category)));
assert.strictEqual(new Set(all.map((c) => c.id)).size, all.length, 'no clip twice');
assert.strictEqual(L.categorize('salsa dance'), 'Dance');
assert.strictEqual(L.categorize('run/jog, veer left'), 'Runs');
assert.strictEqual(L.categorize('A comforts B (2 subjects - subject A)'), 'Two people');
assert.strictEqual(L.guessView('cartwheel'), 'front');
assert.strictEqual(L.guessView('walk'), 'side');
// Our own: the full biped preset's states, as proposals for a character.
const ours = all.filter((c) => c.set === 'rigkit');
assert.strictEqual(ours.length, Object.keys(require('../js/presets/biped').states).length);
const { readRig } = require('../js/lib/config');
const cat = require(path.join(ROOT, 'rigkit.config.js')).characters.map((c) => (typeof c === 'string' ? null : c)).find((c) => c && /cat/.test(c.rig));
if (cat) {
  const ch = { ...cat, rig: path.resolve(ROOT, cat.rig) };
  const pr = L.oursProposal('pounce', ch, readRig(ch), 'my-pounce').poses['my-pounce'];
  assert.strictEqual(pr.view, 'side'); assert.deepStrictEqual(pr.switches, { mouth: 'open' }); assert.ok(Object.keys(pr.parts).length > 3);
}
console.log('motion library: ok');
