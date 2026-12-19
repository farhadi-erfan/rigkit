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

// The agent's brief: the clip, preview, look, fix (limbs among the fixes), apply.
const b = O.importBrief({ clip: '/tmp/x/capture.pose.json', label: 'capture', state: 'wave' }, 'stick');
for (const w of ['from-mocap', '/tmp/x/capture.pose.json', '"wave"', 'rigkit_render_frame', 'limbs', '--no-reach', '--apply']) assert.ok(b.includes(w), `the brief says ${w}`);
console.log('limbs ok');
