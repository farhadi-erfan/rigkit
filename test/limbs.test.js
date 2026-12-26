// Limbs: a part can be told which body part of a person moves it (kept per
// view); and the agent's import brief names the motion and the tools.
'use strict';
const assert = require('assert');
const M = require('../js/lib/mocap');
const O = require('../js/lib/ops');

const parts = ['rig', 'torso', 'head', 'tail', 'armL', 'foreL', 'armR', 'foreR', 'legL', 'shinL'].map((name) => ({ name, parent: null, pivot: [0, 0] }));
const auto = M.mapParts(parts, {});
assert.deepStrictEqual(auto.foreL, { role: 'forearm', side: 'L' });
assert.strictEqual(auto.tail, undefined, 'a tail follows nothing by itself');
// A role by name, nothing, or a joint.
const mine = M.mapParts(parts, { map: { tail: 'arm R', armR: '', foreR: 'RightForeArm' } });
assert.deepStrictEqual(mine.tail, { role: 'arm', side: 'R' });
assert.strictEqual(mine.armR, undefined, 'set to nothing: keeps its own motion');
assert.deepStrictEqual(mine.foreR, { joint: 'RightForeArm' });
assert.deepStrictEqual(M.roleOf('head'), { role: 'head', side: '' });
assert.strictEqual(M.roleOf('elbow L'), null);
assert.ok(M.LIMBS.includes('shin R') && M.LIMBS.includes('hips'));

// A whole limb from its top part; the longest way down.
const tail = [['rig', null, 0, 0], ['body', 'rig', 0, 0], ['tail', 'body', -10, 0], ['tail2', 'tail', -20, 0], ['tuft', 'tail', -11, 0], ['tail3', 'tail2', -30, 0]].map(([name, parent, x, y]) => ({ name, parent, pivot: [x, y] }));
assert.deepStrictEqual(M.wholeLimb(tail, 'tail', 'whole arm R'), { tail: 'arm R', tail2: 'forearm R', tail3: 'hand R' });
assert.throws(() => M.wholeLimb(tail, 'tail', 'whole wing L'));
// Four legs, by place in a side view (faces right), near and far.
const dog = [['rig', null, 0], ['body', 'rig', 0], ['head', 'body', 30], ['legAN', 'body', 20], ['shinAN', 'legAN', 20], ['legAF', 'body', 22], ['shinAF', 'legAF', 22], ['legCN', 'body', -20], ['shinCN', 'legCN', -20], ['legCF', 'body', -18], ['shinCF', 'legCF', -18]].map(([name, parent, x]) => ({ name, parent, pivot: [x, name.startsWith('shin') ? 10 : 0] }));
const four = M.setupLimbs(dog, 'four-legs');
assert.deepStrictEqual(four, { legAN: 'arm L', shinAN: 'forearm L', legAF: 'arm R', shinAF: 'forearm R', legCN: 'thigh L', shinCN: 'shin L', legCF: 'thigh R', shinCF: 'shin R' });
// By name in a front view, whatever their places.
const front = [['rig', null], ['frontLegL', 'rig'], ['frontLegR', 'rig'], ['hindLegL', 'rig'], ['hindLegR', 'rig']].map(([name, parent]) => ({ name, parent, pivot: [0, 0] }));
assert.deepStrictEqual(M.setupLimbs(front, 'four-legs'), { frontLegL: 'arm L', frontLegR: 'arm R', hindLegL: 'thigh L', hindLegR: 'thigh R' });
assert.throws(() => M.setupLimbs(tail, 'four-legs'), /found none/);
assert.strictEqual(M.setupLimbs(parts, 'swap').armL, 'arm R');
assert.strictEqual(M.setupLimbs(parts, 'swap', M.setupLimbs(parts, 'swap')).armL, 'arm L', 'twice is back');
const hb = M.mapParts(parts, { map: M.setupLimbs(parts, 'head-body') });
assert.deepStrictEqual(Object.keys(hb).sort(), ['head', 'rig', 'torso']);

// The agent's brief: the clip, preview, look, fix (limbs among the fixes), apply.
const b = O.importBrief({ clip: '/tmp/x/capture.pose.json', label: 'capture', state: 'wave' }, 'stick');
for (const w of ['from-mocap', '/tmp/x/capture.pose.json', '"wave"', 'rigkit_render_frame', 'limbs', '--no-reach', '--apply']) assert.ok(b.includes(w), `the brief says ${w}`);
console.log('limbs ok');
