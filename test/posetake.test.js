// Pose takes (motion captured from a camera): a take made from a library clip,
// as MediaPipe would report it, goes onto a rig with the same keys as the clip
// itself; its face scores become the character's expressions.
'use strict';
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const M = require('../js/lib/mocap');
const T = require('../js/lib/posetake');
const ML = require('../js/lib/mocaplib');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'rigkit-take-'));

// A take from a BVH clip: each joint where MediaPipe puts its landmark.
function takeOf(bvhFile, { face = null, every = 4 } = {}) {
  const bvh = M.parse(fs.readFileSync(bvhFile, 'utf8'));
  const R = M.bvhRoles(bvh);
  const J = (k) => R[k];
  const childOf = (j) => bvh.joints.findIndex((x) => x.parent === j);
  const frames = [];
  const fps = Math.round(1 / bvh.frameTime / every);
  for (let f = 0, n = 0; f < bvh.frames; f += every, n++) {
    const p = M.pose(bvh, f);
    const hip = p[J('hips')];
    const lm = Array.from({ length: 33 }, () => [0, 0, 0, 0]);
    // BVH: y up, cm. MediaPipe's world: y down, z away from the camera, metres, round the hips.
    const put = (k, v) => { lm[k] = [(v[0] - hip[0]) / 100, -(v[1] - hip[1]) / 100, -(v[2] - hip[2]) / 100, 0.99]; };
    const L = T.LM;
    put(L.hipL, p[J('thighL')]); put(L.hipR, p[J('thighR')]);
    put(L.kneeL, p[J('shinL')]); put(L.kneeR, p[J('shinR')]);
    put(L.ankleL, p[J('footL')]); put(L.ankleR, p[J('footR')]);
    put(L.toeL, p[childOf(J('footL'))]); put(L.toeR, p[childOf(J('footR'))]);
    put(L.shoulderL, p[J('armL')]); put(L.shoulderR, p[J('armR')]);
    put(L.elbowL, p[J('forearmL')]); put(L.elbowR, p[J('forearmR')]);
    put(L.wristL, p[J('handL')]); put(L.wristR, p[J('handR')]);
    put(L.indexL, p[childOf(J('handL'))]); put(L.indexR, p[childOf(J('handR'))]);
    put(L.earL, p[J('head')]); put(L.earR, p[J('head')]);
    const i = lm.map((w) => [0.5 + w[0] / 4, 0.5 + w[1] / 4]);
    frames.push({ t: n / fps, w: lm, i, f: face ? face(n / fps) : undefined });
  }
  return { 'rigkit-pose': 1, fps, width: 1000, height: 1000, source: 'test', frames };
}

// The rig: a side-view biped's parts, as the from-mocap command lists them.
const parts = [
  { name: 'sRig', parent: null, pivot: [0, 0] },
  { name: 'sTorso', parent: 'sRig', pivot: [0, 0] },
  { name: 'sHead', parent: 'sTorso', pivot: [0, -60] },
  { name: 'sLegN', parent: 'sRig', pivot: [0, 0] }, { name: 'sShinN', parent: 'sLegN', pivot: [0, 30] },
  { name: 'sLegF', parent: 'sRig', pivot: [0, 0] }, { name: 'sShinF', parent: 'sLegF', pivot: [0, 30] },
  { name: 'sArmN', parent: 'sTorso', pivot: [0, -50] }, { name: 'sForeN', parent: 'sArmN', pivot: [0, -25] },
  { name: 'sArmF', parent: 'sTorso', pivot: [0, -50] }, { name: 'sForeF', parent: 'sArmF', pivot: [0, -25] },
];

const { file } = ML.resolve('wave', tmp);
const clip = M.parse(fs.readFileSync(file, 'utf8'));
const take = takeOf(file, { face: (t) => (t < 1 ? { jawOpen: 0.05, mouthSmileLeft: 0.7, mouthSmileRight: 0.7 } : t < 1.03 ? { jawOpen: 0.9 } : { jawOpen: 0.8 }) });
const takeFile = path.join(tmp, 'wave.pose.json');
fs.writeFileSync(takeFile, JSON.stringify(take));

// The skeleton reads like a clip: the same roles, a 3D body.
const sk = M.load(takeFile, tmp);
assert.ok(T.RE.test(takeFile));
assert.ok(sk.take, 'a take keeps its face');
const roles = M.bvhRoles(sk);
for (const k of ['hips', 'head', 'thighL', 'shinR', 'footL', 'armR', 'forearmL', 'handR']) assert.ok(roles[k] !== undefined, `the take's skeleton has ${k}`);
assert.strictEqual(M.detectView(sk).view, M.detectView(clip).view, 'the take is judged side or front like the clip');

// The same motion, from the take and from the clip: limb angles agree (the take is smoothed and sampled down).
const a = M.retarget(clip, parts, { front: true, every: 2 });
const b = M.retarget(sk, parts, { front: true, every: 2 });
const at = (keys, part, u) => { const k = keys[part] && keys[part].rot; if (!k) return null; let best = k[0]; for (const x of k) if (Math.abs(x.t - u) < Math.abs(best.t - u)) best = x; return best.v; };
let worst = 0;
for (const part of ['sArmN', 'sForeN', 'sArmF', 'sLegN']) for (const u of [0.2, 0.4, 0.6, 0.8]) {
  const x = at(a.keys, part, u), y = at(b.keys, part, u);
  if (x == null || y == null) continue;
  let d = Math.abs(x - y) % 360; d = Math.min(d, 360 - d);
  worst = Math.max(worst, d);
}
assert.ok(worst < 20, `limb angles from the take match the clip's (worst ${worst.toFixed(1)}°)`);

// The face: a smile, then an open mouth; a 1-frame blip in between is ignored.
const switches = { mouth: { default: 'smile', options: { smile: [], flat: [], open: [], pant: [] } }, look: { default: 'a', options: { a: [], b: [] } } };
const fk = T.faceKeys(sk.take, switches, [0, sk.take.seconds]);
assert.deepStrictEqual(fk.keys.mouth.map((k) => k.v), ['smile', 'open'], 'smile, then open');
assert.ok(fk.keys.mouth[1].t > 0.2 && fk.keys.mouth[1].t < 0.9);
assert.ok(!fk.keys.look, 'a group a face can\'t show is left alone');
assert.deepStrictEqual(T.meaningOf(['flat', 'laugh', 'sad', 'blink', 'x']), { laugh: ['open', 'smile'], sad: ['frown'], blink: ['blink'] });
// No face: the body still goes on.
fs.writeFileSync(path.join(tmp, 'nf.pose.json'), JSON.stringify(takeOf(file)));
const nf = T.faceKeys(M.load(path.join(tmp, 'nf.pose.json'), tmp).take, switches, [0, 1]);
assert.deepStrictEqual(nf.keys, {});
assert.match(nf.notes.join(' '), /no face/);
assert.throws(() => T.skeleton({ 'rigkit-pose': 1, fps: 30, frames: [null, null] }), /no body/);
fs.rmSync(tmp, { recursive: true, force: true });
console.log('pose takes: ok');
