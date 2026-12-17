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

const T = resolve('tri');
assert.deepStrictEqual(Object.keys(T.rig.views), ['front', 'quarter', 'side']);
assert.ok(T.rig.views.quarter.name === 'quarter_rig');
// Played on the quarter view (the studio's Plays on), wave keys its parts.
fs.mkdirSync(path.join(tmp, 'characters/tri/edits'), { recursive: true });
fs.writeFileSync(path.join(tmp, 'characters/tri/edits/poses.json'), JSON.stringify({ wave: { view: 'quarter' } }));
const T2 = resolve('tri').r.states.find((s) => s.name === 'wave');
assert.strictEqual(T2.pose.quarter.opacity, 1);
assert.ok(T2.pose.quarter_armR && T2.pose.quarter_armR.rot);
fs.rmSync(tmp, { recursive: true, force: true });
console.log('project views: ok');
