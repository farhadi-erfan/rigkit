// A project's own views (rigkit.project.json "views.drawn"): new characters
// are drawn in them, and an animation made for a view a character lacks plays
// on the nearest one it has, with its keys renamed into that view's parts.
'use strict';
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const VK = require('../js/lib/viewkinds');
const P = require('../js/lib/project');
const G = require('../js/lib/generate');

// Kinds and stand-ins.
assert.strictEqual(VK.kindOf('quarter'), 'quarter');
assert.strictEqual(VK.kindOf('right'), 'side');
assert.strictEqual(VK.pick('front', ['side']), 'side');
assert.strictEqual(VK.pick('side', ['front', 'quarter']), 'quarter');
assert.strictEqual(VK.pick('walkView', ['front'], { walkView: 'side' }), 'front');

// Settings: validated, perspective follows, every drawn view required by default.
assert.throws(() => P.validate({ views: { drawn: [{ name: 'side', kind: 'side' }, { name: 'right', kind: 'side' }] } }), /one side view/);
assert.throws(() => P.validate({ views: { drawn: [{ name: 'front', kind: 'sideways' }] } }), /kind/);
assert.deepStrictEqual(P.viewsOfSettings({ perspective: 'topdown' }).map((v) => v.name), ['down', 'up', 'side']);
assert.strictEqual(P.setOf(VK.SETS.side.views), 'side');

// Turnaround asks for the views, left to right.
assert.match(G.turnaround('a cat', VK.SETS['front-quarter-side'].views), /three views side by side.*front.*three-quarter.*side view facing right/);

// A scratch project: a side-only character and a front, quarter and side one.
const K = path.resolve(__dirname, '..');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'rigkit-views-'));
const cfgFile = path.join(tmp, 'rigkit.config.js');
fs.writeFileSync(cfgFile, `module.exports = { ...require(${JSON.stringify(path.join(K, 'js/presets/biped'))}), characters: [], out: 'build' };\n`);
const N = require('../js/lib/newchar');
const setViews = (set) => P.write(cfgFile, { views: { drawn: VK.SETS[set].views } });
setViews('side');
N.create(cfgFile, { name: 'linea' });
setViews('front-quarter-side');
N.create(cfgFile, { name: 'tri' });
const C = require('../js/lib/config');
const S = require('../js/lib/states');
delete require.cache[require.resolve(cfgFile)];
const cfg = C.load(cfgFile);
const resolve = (n) => { const ch = cfg.characters.find((c) => c.name === n); return { rig: C.readRig(ch), r: S.resolve(C.readRig(ch), C.setupFor(cfg, ch), {}) }; };

const L = resolve('linea');
assert.deepStrictEqual(Object.keys(L.rig.views), ['side']);
const idle = L.r.states.find((s) => s.name === 'idle');
assert.ok(idle.pose.sTail && idle.pose.sTail.rot, 'idle on a side-only character: the front tail keys move the side tail');
assert.ok(L.r.states.find((s) => s.name === 'wave').pose.sArmN.rot, 'wave raises the near arm');
// The view a state plays on, the one it asks for, and which keyed part each played part follows.
const lw = L.r.states.find((s) => s.name === 'wave');
assert.strictEqual(lw.view, 'side');
assert.strictEqual(lw.asked, null, 'wave names no view: it plays on the first');
assert.strictEqual(lw.alias.sArmN, 'armR', 'the near arm plays the right arm\'s keys');

const T = resolve('tri');
assert.deepStrictEqual(Object.keys(T.rig.views), ['front', 'quarter', 'side']);
assert.ok(T.rig.views.quarter.name === 'quarter_rig');
// Played on the quarter view (the studio's Plays on), wave keys its parts.
fs.mkdirSync(path.join(tmp, 'characters/tri/edits'), { recursive: true });
fs.writeFileSync(path.join(tmp, 'characters/tri/edits/poses.json'), JSON.stringify({ wave: { view: 'quarter' } }));
const T2 = resolve('tri').r.states.find((s) => s.name === 'wave');
assert.strictEqual(T2.pose.quarter.opacity, 1);
assert.ok(T2.pose.quarter_armR && T2.pose.quarter_armR.rot);
// Inputs reach every view: dir mirrors the quarter view too, the gaze moves its pupils.
const TI = T.r.inputs;
if (TI.dir) assert.deepStrictEqual(Object.keys(TI.dir.toggle.on).sort(), ['quarterFlip', 'sideFlip']);
if (TI.lookX) assert.ok(TI.lookX.blend.poses[0].quarter_pupils, 'the gaze moves the quarter view\'s pupils');
// Motion import onto a part named for its view finds its role.
const MP = require('../js/lib/mocap').mapParts;
if (MP) assert.deepStrictEqual(MP([{ name: 'quarter_armL' }, { name: 'quarter_rig' }]), { quarter_armL: { role: 'arm', side: 'L' }, quarter_rig: { role: 'hips', side: '' } });
assert.strictEqual(T2.view, 'quarter');
assert.strictEqual(T2.alias.quarter_armR, 'armR');
// Top-down with the diagonals: drawn top-down, downRight and upRight cloned on
// facing (mirrored for the left), and project check counts them.
assert.strictEqual(VK.kindOf('downLeft'), 'downQuarter');
assert.match(G.turnaround('a hen', VK.SETS.isometric.views), /two views.*diagonal/);
setViews('topdown8');
N.create(cfgFile, { name: 'hen8' });
delete require.cache[require.resolve(cfgFile)];
const cfg8 = C.load(cfgFile), hen = cfg8.characters.find((c) => c.name === 'hen8');
assert.deepStrictEqual(Object.keys(C.readRig(hen).views), ['down', 'up', 'side', 'downRight', 'upRight']);
const facing = C.setupFor(cfg8, hen).inputs(hen.options || {}).facing.views.map((v) => v.view + (v.mirror ? ':m' : ''));
assert.deepStrictEqual(facing.slice(4), ['downRight', 'downRight:m', 'upRight', 'upRight:m']);
assert.deepStrictEqual(P.check(cfgFile).find((c) => c.character === 'hen8').missing, []);
fs.rmSync(tmp, { recursive: true, force: true });
console.log('project views: ok');
