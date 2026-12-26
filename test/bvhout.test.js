// BVH export (js/lib/bvhout.js): a character's animation as a skeleton for 3D
// tools. The file parses as BVH, joints sit at the parts' pivots with the
// usual skeleton names, turns are about z (the rig's turns, reversed for y up),
// and reading it back through rigkit's own BVH import gives the same angles.
'use strict';
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');
const ROOT = path.join(__dirname, '..');
const BIN = path.join(ROOT, 'bin', 'rigkit.js');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'rigkit-bvhout-'));
fs.cpSync(path.join(ROOT, 'examples'), path.join(tmp, 'examples'), { recursive: true, filter: (f) => !/\/build(\/|$)/.test(f) });
fs.copyFileSync(path.join(ROOT, 'rigkit.config.js'), path.join(tmp, 'rigkit.config.js'));
for (const d of ['js', 'python']) fs.symlinkSync(path.join(ROOT, d), path.join(tmp, d), 'dir');
fs.mkdirSync(path.join(tmp, 'node_modules')); fs.symlinkSync(ROOT, path.join(tmp, 'node_modules', 'rigkit'), 'dir');
const rk = (...a) => execFileSync(process.execPath, [BIN, ...a], { cwd: tmp, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });

const C = require(path.join(ROOT, 'js/lib/config'));
const M = require(path.join(ROOT, 'js/lib/mocap'));
const SV = require(path.join(ROOT, 'js/lib/svg'));
const cfgFile = path.join(tmp, 'rigkit.config.js');
const cfg = C.load(cfgFile), cat = cfg.characters.find((c) => c.name === 'cat');
const poses = () => { const s = C.setupFor(C.load(cfgFile), cat); return typeof s.poses === 'function' ? s.poses(cat.options) : s.poses; };

// The cat's walk (side view) as BVH.
const file = path.join(tmp, 'walk.bvh');
const said = JSON.parse(rk('anim', 'cat', 'export', 'walk', '--bvh', file, '--json'));
assert.strictEqual(said.view, 'side');
const text = fs.readFileSync(file, 'utf8');
assert.match(text, /^HIERARCHY\nROOT Root\n/);
const bvh = M.parse(text);
const walk = poses().walk;
assert.strictEqual(bvh.frames, walk.frames, 'a loop: one row per frame');
assert.ok(Math.abs(bvh.frameTime - 1 / 60) < 1e-3);
const names = bvh.joints.filter((j) => !j.end).map((j) => j.name);
for (const n of ['Root', 'Hips', 'Head']) assert.ok(names.includes(n), `${n} in ${names.join(', ')}`);
assert.ok(names.some((n) => /^(Left|Right)UpLeg$/.test(n)) && names.some((n) => /^(Left|Right)ForeArm$/.test(n)), names.join(', '));
assert.strictEqual(new Set(names).size, names.length, 'joint names are unique');

// A joint's turn about z is the part's turn, reversed (y up).
const j = said.joints.find((x) => /^(Left|Right)UpLeg$/.test(x.name));
const ji = bvh.joints.findIndex((x) => x.name === j.name);
const col = bvh.joints.slice(0, ji).reduce((n, x) => n + x.channels.length, 0) + bvh.joints[ji].channels.indexOf('Zrotation');
const zAt = (f) => bvh.data[f][col];
for (const f of [0, 10, 25]) assert.ok(Math.abs(zAt(f) + SV.valueAt(walk.parts[j.part].rot, f / walk.frames, walk.frames)) < 1e-3, `${j.part} at frame ${f}`);

// Back through rigkit's own BVH import: the same angles at the first frame.
rk('anim', 'cat', 'new-state', 'back', '--frames', String(walk.frames), '--view', 'side');
rk('anim', 'cat', 'from-mocap', file, '--state', 'back', '--view', 'side', '--apply');
const back = poses().back;
let compared = 0;
for (const p of Object.keys(back.parts)) {
  if (!walk.parts[p] || walk.parts[p].rot === undefined || back.parts[p].rot === undefined) continue;
  const a = SV.valueAt(walk.parts[p].rot, 0, walk.frames), b = SV.valueAt(back.parts[p].rot, 0, back.frames);
  assert.ok(Math.abs(a - b) < 3, `${p}: ${a} exported, ${b} read back`);
  compared++;
}
assert.ok(compared >= 4, `compared ${compared} parts`);

// One animation per file; a view it doesn't have is refused.
assert.throws(() => rk('anim', 'cat', 'export', 'walk,run', '--bvh', file), /one animation per file/);
assert.throws(() => rk('anim', 'cat', 'export', 'walk', '--bvh', file, '--view', 'nope'), /has no view "nope"/);

fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 3 });
console.log('bvhout: ok');
