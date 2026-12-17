// Expression groups keyed over time: a state's switch can be keys
// ([{t, v: option}]), each held until the next, in the SVG and the setup.
'use strict';
const assert = require('assert');
const path = require('path');
const S = require('../js/lib/states');
const { readRig } = require('../js/lib/config');
const svg = require('../js/lib/svg');

assert.deepStrictEqual(S.switchKeys('open', 'smile'), [{ t: 0, v: 'open' }]);
assert.deepStrictEqual(S.switchKeys(undefined, 'smile'), [{ t: 0, v: 'smile' }]);
assert.deepStrictEqual(S.switchKeys([{ t: 0.5, v: 'open' }, { t: 0.2, v: 'smile' }], 'flat'), [{ t: 0, v: 'smile' }, { t: 0.2, v: 'smile' }, { t: 0.5, v: 'open' }, { t: 1, v: 'open' }]);
assert.deepStrictEqual(S.switchKeys([{ t: 0, v: 'open' }, { t: 0.7, v: 'open' }], 'flat'), [{ t: 0, v: 'open' }]);

const ROOT = path.join(__dirname, '..');
const cfg = require(path.join(ROOT, 'rigkit.config.js'));
const c = cfg.characters.find((x) => typeof x !== 'string' && /cat/.test(x.rig));
const ch = { ...c, name: 'cat', rig: path.resolve(ROOT, c.rig) };
const rig = readRig(ch, { edits: false });
const biped = require('../js/presets/biped');
const setup = { ...biped, states: { idle: { mouth: [{ t: 0, v: 'smile' }, { t: 0.5, v: 'open' }] } } };
const R = S.resolve(rig, setup, ch.options || {});
const pose = R.states[0].pose;
assert.deepStrictEqual(pose.mOpen.opacity.map((k) => [k.t, k.v, k.ease]), [[0, 0, 'hold'], [0.5, 1, 'hold'], [1, 1, 'hold']]);
assert.deepStrictEqual(pose.mSmile.opacity.map((k) => k.v), [1, 0, 0]);
let out = svg.build(rig, setup, ch, null, null); out = typeof out === 'string' ? out : JSON.stringify(out);
assert.ok(/@keyframes rk-[\w-]+-idle-mOpen \{ 0% \{ opacity:0; \}/.test(out), 'the open mouth fades in by keyframes');
assert.throws(() => S.resolve(rig, { ...setup, states: { idle: { mouth: [{ t: 0, v: 'nope' }, { t: 0.5, v: 'open' }] } } }, {}), /no option "nope"/);
console.log('keyed expressions: ok');
