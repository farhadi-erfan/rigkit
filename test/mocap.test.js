// Motion capture onto a rig (mocap.js): a made-up BVH walk with known angles.
'use strict';
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const M = require('../js/lib/mocap');
const C = require('../js/lib/config');

// A Mixamo-named skeleton facing +Z, Y up, walking +Z: one cycle a second.
function walkBvh(seconds = 2, fps = 60) {
  const leg = (s) => `JOINT ${s}UpLeg { OFFSET ${s === 'Left' ? 8 : -8} -5 0 CHANNELS 3 Zrotation Xrotation Yrotation
    JOINT ${s}Leg { OFFSET 0 -40 0 CHANNELS 3 Zrotation Xrotation Yrotation
      JOINT ${s}Foot { OFFSET 0 -40 0 CHANNELS 3 Zrotation Xrotation Yrotation
        JOINT ${s}ToeBase { OFFSET 0 -4 10 CHANNELS 3 Zrotation Xrotation Yrotation End Site { OFFSET 0 0 4 } } } } }`;
  const arm = (s) => `JOINT ${s}Arm { OFFSET ${s === 'Left' ? 15 : -15} 20 0 CHANNELS 3 Xrotation Zrotation Yrotation
      JOINT ${s}ForeArm { OFFSET ${s === 'Left' ? 25 : -25} 0 0 CHANNELS 3 Zrotation Xrotation Yrotation
        JOINT ${s}Hand { OFFSET ${s === 'Left' ? 25 : -25} 0 0 CHANNELS 3 Zrotation Xrotation Yrotation End Site { OFFSET ${s === 'Left' ? 8 : -8} 0 0 } } } }`;
  const h = `HIERARCHY
ROOT mixamorig:Hips { OFFSET 0 0 0 CHANNELS 6 Xposition Yposition Zposition Zrotation Xrotation Yrotation
  JOINT mixamorig:Spine { OFFSET 0 10 0 CHANNELS 3 Zrotation Xrotation Yrotation
    JOINT Head { OFFSET 0 30 0 CHANNELS 3 Zrotation Xrotation Yrotation End Site { OFFSET 0 12 0 } }
    ${arm('Left')} ${arm('Right')} }
  ${leg('Left')} ${leg('Right')} }
MOTION
Frames: ${seconds * fps + 1}
Frame Time: ${1 / fps}
`;
  const rows = [];
  for (let f = 0; f <= seconds * fps; f++) {
    const t = f / fps, c = Math.cos(2 * Math.PI * t), k = Math.sin(Math.PI * t) ** 2;
    const legs = (thigh, knee) => [0, thigh, 0, 0, knee, 0, 0, 0, 0, 0, 0, 0];
    const kneeR = Math.sin(Math.PI * (t + 0.5)) ** 2;
    rows.push([
      0, 90 + 2 * Math.cos(4 * Math.PI * t), 100 * t, 0, 0, 0, // hips
      0, 0, 0, 0, 0, 0, // spine, head
      20 * c, -80, 0, 0, 0, 0, 0, 0, 0, // left arm swings back as the left leg goes forward
      -20 * c, 80, 0, 0, 0, 0, 0, 0, 0,
      ...legs(-30 * c, 40 * k), ...legs(30 * c, 40 * kneeR),
    ].map((v) => +v.toFixed(4)).join(' '));
  }
  // One statement a line, like real BVH files (Blender's reader needs that).
  return h.replace(/[ \t]*(JOINT|End Site|OFFSET|CHANNELS|\{|\})/g, '\n$1').replace(/\n\s*\n/g, '\n').replace(/^\n/, '') + rows.join('\n') + '\n';
}

const bvh = M.parse(walkBvh());
assert.strictEqual(bvh.frames, 121);
assert.ok(bvh.joints.some((j) => j.name === 'Hips'), 'mixamorig: prefixes are dropped');
const P = M.pose(bvh, 0);
const ix = (n) => bvh.joints.findIndex((j) => j.name === n);
assert.ok(P[ix('LeftLeg')][2] > 15, 'left thigh forward (+Z) at the start');

// The example cat's side view.
const root = path.join(__dirname, '..');
const cfg = C.load(path.join(root, 'rigkit.config.js'));
const cat = cfg.characters.find((c) => c.name === 'cat');
const rig = C.readRig(cat);
const parts = [];
const walk = (n, parent) => { if (n.kind === 'part') { parts.push({ name: n.name, parent, pivot: n.pivot }); n.children.forEach((c) => walk(c, n.name)); } };
walk(rig.views.side, null);

const r = M.retarget(bvh, parts, { cycle: true, from: 0 });
assert.deepStrictEqual(r.span, [0, 1], 'one cycle found: ' + r.span);
assert.strictEqual(r.frames, 60);
for (const [p, j] of Object.entries({ sLegN: 'LeftUpLeg', sShinN: 'LeftLeg', sLegF: 'RightUpLeg', sShinF: 'RightLeg', sArmN: 'LeftArm', sForeN: 'LeftForeArm', sTorso: 'Spine', sHead: 'Head', sRig: 'Hips' })) assert.strictEqual(r.map[p], j, `${p} <- ${r.map[p]}`);
assert.ok(!r.map.sTail, 'a tail has no joint and keeps its own motion');
const at = (part, ch, t) => r.keys[part][ch].reduce((a, k) => (Math.abs(k.t - t) < Math.abs(a.t - t) ? k : a)).v;
// Facing right: forward is +x on screen, so a leg swung forward turns counter-clockwise (negative).
assert.ok(Math.abs(at('sLegN', 'rot', 0) + 30) < 1, 'near thigh 30 forward: ' + at('sLegN', 'rot', 0));
assert.ok(Math.abs(at('sLegF', 'rot', 0) - 30) < 1, 'far thigh 30 back: ' + at('sLegF', 'rot', 0));
assert.ok(Math.abs(at('sShinN', 'rot', 0.5) - 40) < 1.5, 'knee bent 40 relative to the thigh: ' + at('sShinN', 'rot', 0.5));
assert.ok(Math.abs(at('sShinN', 'rot', 0)) < 1, 'straight knee');
assert.ok(Math.abs(at('sArmN', 'rot', 0) - at('sArmF', 'rot', 0) - 40) < 3, 'arms swing opposite: ' + at('sArmN', 'rot', 0) + ' ' + at('sArmF', 'rot', 0));
assert.ok(Math.abs(at('sTorso', 'rot', 0.3)) < 0.5 && Math.abs(at('sHead', 'rot', 0.3)) < 0.5, 'upright');
// Bob and travel, scaled by leg length (cat thigh 13 units over the actor's 40).
assert.ok(Math.abs(r.scale - 13 / 40) < 0.01, 'scale ' + r.scale);
assert.ok(Math.abs(r.travel - 100 * r.scale) < 0.5, 'travel ' + r.travel);
const ys = r.keys.sRig.y.map((k) => k.v);
assert.ok(Math.max(...ys) - Math.min(...ys) > 1 && Math.max(...ys) - Math.min(...ys) < 1.5, 'bob ±0.65');
// Loops: the last key repeats the first.
for (const [p, ch] of Object.entries(r.keys)) for (const keys of Object.values(ch)) assert.ok(Math.abs(keys[0].v - keys[keys.length - 1].v) < 0.11, `${p} loops`);
// --map: leave a part alone, or name its joint.
const r2 = M.retarget(bvh, parts, { cycle: true, from: 0, map: { sArmN: '', sForeN: 'RightForeArm' } });
assert.ok(!r2.keys.sArmN && r2.map.sForeN === 'RightForeArm');

// The command, without --apply (nothing written).
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rigkit-mocap-test-'));
const file = path.join(dir, 'walk.bvh');
fs.writeFileSync(file, walkBvh());
const CLI = require('../js/lib/cli');
let said = '';
const log = console.log;
console.log = (s) => { said += s + '\n'; };
try { CLI.animCmd(['cat', 'from-mocap', file, '--cycle', '--json', '--config', path.join(root, 'rigkit.config.js')]); } finally { console.log = log; }
const res = JSON.parse(said);
assert.strictEqual(res.view, 'side');
assert.strictEqual(res.map.sLegN, 'LeftUpLeg');
assert.ok(!res.applied);
// FBX through Blender (slow; only with RIGKIT_TEST_BLENDER=1 and Blender installed):
// the same walk made into an FBX gives the same angles and travel.
const blender = process.env.RIGKIT_TEST_BLENDER && M.findBlender();
if (blender) {
  const fbx = path.join(dir, 'walk.fbx');
  const py = `import bpy\nbpy.ops.wm.read_factory_settings(use_empty=True)\nbpy.ops.import_anim.bvh(filepath=${JSON.stringify(file)}, update_scene_fps=True, update_scene_duration=True)\nbpy.ops.export_scene.fbx(filepath=${JSON.stringify(fbx)}, bake_anim=True, add_leaf_bones=False)`;
  require('child_process').spawnSync(blender, ['-b', '--factory-startup', '--python-expr', py], { encoding: 'utf8' });
  const rf = M.retarget(M.load(fbx, dir), parts, { cycle: true, from: 0 });
  const atF = (part, t) => rf.keys[part].rot.reduce((a, k) => (Math.abs(k.t - t) < Math.abs(a.t - t) ? k : a)).v;
  assert.ok(Math.abs(rf.span[1] - 1) < 0.05, 'fbx cycle ' + rf.span);
  for (const p of ['sLegN', 'sLegF', 'sShinN', 'sArmN']) for (const t of [0, 0.25, 0.5]) assert.ok(Math.abs(atF(p, t) - at(p, 'rot', t)) < 2, `fbx ${p} at ${t}: ${atF(p, t)} vs ${at(p, 'rot', t)}`);
  assert.ok(Math.abs(rf.travel - r.travel) < 1, 'fbx travel ' + rf.travel);
  console.log('mocap: fbx through Blender ok');
}
// An opening T-pose (CMU's calibration frame) is skipped; a clip without one
// starts at 0, and lying down with the arms out (get-up) isn't one.
{
  const idx = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'mocap', 'index.json'), 'utf8'));
  const clip = (id) => { const c = idx.clips.find((x) => x.id === id); const b = M.parse(fs.readFileSync(path.join(__dirname, '..', 'mocap', c.file), 'utf8')); return [b, M.bvhRoles(b)]; };
  for (const id of ['dance', 'wave', 'get-up']) { const [b, r] = clip(id); const e = M.tposeEnd(b, r); assert.ok(e >= 1 && e * b.frameTime < 0.2, `${id}: T-pose ends at ${e}`); }
  for (const id of ['walk', 'run', 'drunk-walk']) { const [b, r] = clip(id); assert.strictEqual(M.tposeEnd(b, r), 0, `${id}: no T-pose`); }
  console.log('mocap: opening T-pose skipped ok');
}
// Front view: sideways moves show (a cartwheel turns the torso right round and
// travels sideways; a wave's hand swings far wider than seen from the side).
{
  const idx = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'mocap', 'index.json'), 'utf8'));
  const clip = (id) => M.parse(fs.readFileSync(path.join(__dirname, '..', 'mocap', idx.clips.find((x) => x.id === id).file), 'utf8'));
  const front = [{ name: 'rig', parent: null, pivot: [50, 116] }, { name: 'torso', parent: 'rig', pivot: [50, 90] }, { name: 'head', parent: 'torso', pivot: [50, 55] },
    { name: 'armL', parent: 'torso', pivot: [47, 60] }, { name: 'foreL', parent: 'armL', pivot: [38, 75] }, { name: 'armR', parent: 'torso', pivot: [53, 60] }, { name: 'foreR', parent: 'armR', pivot: [62, 75] },
    { name: 'legL', parent: 'rig', pivot: [48, 90] }, { name: 'shinL', parent: 'legL', pivot: [45, 103] }, { name: 'legR', parent: 'rig', pivot: [52, 90] }, { name: 'shinR', parent: 'legR', pivot: [55, 103] }];
  const span = (k) => Math.max(...k.map((x) => x.v)) - Math.min(...k.map((x) => x.v));
  const cw = M.retarget(clip('cartwheel'), front, { front: true, loop: false });
  assert.ok(span(cw.keys.torso.rot) > 300, 'cartwheel torso turns ' + span(cw.keys.torso.rot));
  assert.ok(cw.keys.rig.x && span(cw.keys.rig.x) > 50, 'cartwheel travels sideways');
  assert.strictEqual(cw.travel, null, 'no forward ground in a front view');
  const wf = M.retarget(clip('wave'), front, { front: true, loop: false }), ws = M.retarget(clip('wave'), front, { loop: false });
  // The waving hand swings side to side: the forearm's swing is far wider face on.
  const fore = (r) => Math.max(span(r.keys.foreL.rot), span(r.keys.foreR.rot));
  assert.ok(fore(wf) > 1.5 * fore(ws), `wave forearm: front ${fore(wf)} vs side ${fore(ws)}`);
  console.log('mocap: front view ok');
}
fs.rmSync(dir, { recursive: true, force: true });
console.log('mocap: ok');
