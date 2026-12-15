// Stick Nodes import (stickfile.mjs + mocap.js): a stickman written here by the
// sticknodes-rs spec (.nodes, version 223), its body found; and stick motion as
// positions through retarget (an in-place walk's ground from the planted foot).
'use strict';
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const M = require('../js/lib/mocap');

// A .nodes figure, version 223 (no polyfills, no build number). Node: type,
// draw index, static, stretchy, segment colour, gradient, reverse gradient,
// segment scale, local x, local y, scale, default length, length, default
// thickness, thickness, local angle, colour, gradient colour, children.
function nodesFile(tree) {
  const out = [];
  const i8 = (v) => { const b = Buffer.alloc(1); b.writeInt8(v); out.push(b); };
  const u8 = (v) => { const b = Buffer.alloc(1); b.writeUInt8(v); out.push(b); };
  const i32 = (v) => { const b = Buffer.alloc(4); b.writeInt32BE(v); out.push(b); };
  const f32 = (v) => { const b = Buffer.alloc(4); b.writeFloatBE(v); out.push(b); };
  i32(223); f32(1); i32(-1); // version, scale, colour
  let id = 0;
  const node = (n) => {
    i8(n.type); i32(id++); u8(n.static ? 1 : 0); u8(0); u8(0); u8(0); u8(0); u8(0);
    const a = (n.angle || 0) * Math.PI / 180;
    f32(Math.cos(a) * (n.length || 0)); f32(Math.sin(a) * (n.length || 0)); f32(1);
    f32(n.length || 0); f32(n.length || 0); i32(n.thick ?? 6); i32(n.thick ?? 6);
    f32(n.angle || 0); i32(-1); i32(-1);
    i32((n.kids || []).length); for (const k of n.kids || []) node(k);
  };
  node(tree);
  return Buffer.concat(out);
}
// Angles: degrees, counter-clockwise from +x, each relative to its parent's.
// Facing right: the feet point +x. Draw order: depth first, so the second leg
// and arm (written later) are in front: the near ones.
const seg = (length, angle, kids, extra = {}) => ({ type: 1, length, angle, kids, ...extra });
const leg = (hip) => seg(40, hip, [seg(40, 10, [seg(12, 80)])]);
const arm = (sh) => seg(30, sh, [seg(30, 20)]);
const stickman = { type: -1, kids: [
  leg(-100), leg(-80),
  seg(60, 90, [seg(10, 0, [{ type: 2, length: 30, angle: 0 }]), arm(-160), arm(-150)]),
] };

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rigkit-stick-'));
try {
  const f = path.join(dir, 'man.nodes');
  fs.writeFileSync(f, nodesFile(stickman));
  const b = M.loadStick(f);
  assert.strictEqual(b.stick.facing, 'right', 'facing ' + b.stick.facing);
  const body = b.stick.body;
  assert.strictEqual(body.spine.length, 1, 'spine ' + body.spine);
  assert.strictEqual(body.head.length, 2, 'head ' + body.head);
  for (const k of ['legL', 'legR']) assert.strictEqual(body[k].length, 3, `${k} ${body[k]}`);
  for (const k of ['armL', 'armR']) assert.strictEqual(body[k].length, 2, `${k} ${body[k]}`);
  // The near leg is the one drawn in front (written later: a higher draw index).
  assert.ok(body.legL[0] > body.legR[0] && body.armL[0] > body.armR[0], 'near limbs drawn in front');
  const roles = M.bvhRoles(b);
  for (const r of ['hips', 'spine', 'head', 'thighL', 'shinL', 'footL', 'thighR', 'armL', 'forearmL', 'armR']) assert.ok(roles[r] !== undefined, 'role ' + r);
  const p = M.pose(b, 0);
  assert.ok(p[roles.head][1] > p[roles.hips][1] && p[roles.footL][1] < p[roles.hips][1], 'y is up');
  console.log('stick-import: .nodes body ok');

  // Facing left: the same figure mirrored is turned to face right.
  const mirror = (n) => ({ ...n, angle: n.angle != null ? 180 - n.angle : n.angle, kids: (n.kids || []).map((k) => ({ ...mirror(k), angle: k.angle != null ? -k.angle : k.angle })) });
  const left = { type: -1, kids: stickman.kids.map((k) => ({ ...mirror(k), angle: 180 - k.angle })) };
  fs.writeFileSync(f, nodesFile(left));
  const bl = M.loadStick(f);
  assert.strictEqual(bl.stick.facing, 'left');
  const pl = M.pose(bl, 0), rl = M.bvhRoles(bl);
  assert.ok(pl[rl.footL][0] > pl[rl.shinL][0], 'turned to face right: toes towards +x');
  console.log('stick-import: facing left ok');

  // The main node needn't be at the hips: the same man rooted at the shoulders,
  // with a static drawn shape (decoration) hanging off the hips.
  const shoulders = { type: -1, kids: [
    seg(10, 90, [{ type: 2, length: 30, angle: 0 }]), arm(-70), arm(-60),
    seg(60, -90, [leg(-10), leg(10), { type: 1, length: 50, angle: 170, static: true }]),
  ] };
  fs.writeFileSync(f, nodesFile(shoulders));
  const bs = M.loadStick(f);
  for (const k of ['legL', 'legR']) assert.strictEqual(bs.stick.body[k].length, 3, `rooted at the shoulders: ${k} ${bs.stick.body[k]}`);
  for (const k of ['armL', 'armR']) assert.strictEqual(bs.stick.body[k].length, 2, `rooted at the shoulders: ${k} ${bs.stick.body[k]}`);
  const ps = M.pose(bs, 0), rs = M.bvhRoles(bs);
  assert.ok(ps[rs.head][1] > ps[rs.hips][1] + 30, 'hips found below the shoulders');
  console.log('stick-import: main node elsewhere ok');
} finally { fs.rmSync(dir, { recursive: true, force: true }); }

// An in-place walk given as positions: its ground is the planted foot's slide.
{
  const N = 40, stride = 30, joints = [];
  const J = (name, parent, end = false) => joints.push({ name, parent, end, offset: [0, 0, 0], channels: [] }) - 1;
  const hips = J('Hips', -1), sp = J('Spine', hips), hd = J('Head', sp); J('Head_end', hd, true);
  const ids = {};
  for (const s of ['Left', 'Right']) { ids[s] = [J(s + 'UpLeg', hips)]; ids[s].push(J(s + 'Leg', ids[s][0])); ids[s].push(J(s + 'Leg_end', ids[s][1], true)); }
  for (const s of ['Left', 'Right']) { const a = J(s + 'Arm', sp); J(s + 'Arm_end', a, true); }
  const positions = [];
  for (let f = 0; f <= N; f++) {
    const P = [];
    P[hips] = [0, 80, 0]; P[sp] = [0, 80, 0]; P[hd] = [0, 140, 0]; P[hd + 1] = [0, 160, 0];
    for (const [s, ph, z] of [['Left', 0, -1], ['Right', 0.5, 1]]) {
      const t = (f / N + ph) % 1;
      // Planted (t < 0.5): the foot slides back at stride per half cycle; else it swings forward in the air.
      const x = t < 0.5 ? stride / 2 - stride * (t / 0.5) : -stride / 2 + stride * ((t - 0.5) / 0.5);
      const y = t < 0.5 ? 0 : 10 * Math.sin(Math.PI * (t - 0.5) / 0.5);
      P[ids[s][0]] = [0, 80, z]; P[ids[s][2]] = [x, y, z]; P[ids[s][1]] = [x / 2 + 5, (80 + y) / 2, z];
    }
    for (const s of ['Left', 'Right']) { const a = joints.findIndex((j) => j.name === s + 'Arm'); P[a] = [0, 130, s === 'Left' ? -1 : 1]; P[a + 1] = [0, 100, s === 'Left' ? -1 : 1]; }
    positions.push(P);
  }
  const bvh = { joints, positions, frames: N + 1, frameTime: 1 / 30 };
  const parts = [{ name: 'sRig', parent: null, pivot: [50, 116] }, { name: 'sTorso', parent: 'sRig', pivot: [50, 80] }, { name: 'sHead', parent: 'sTorso', pivot: [50, 50] },
    { name: 'sLegN', parent: 'sRig', pivot: [50, 80] }, { name: 'sShinN', parent: 'sLegN', pivot: [50, 98] }, { name: 'sLegF', parent: 'sRig', pivot: [50, 80] }, { name: 'sShinF', parent: 'sLegF', pivot: [50, 98] }];
  const r = M.retarget(bvh, parts, { loop: true });
  // Rig leg 18 units, actor leg 40ish: scale ~0.45; the foot slides 2 strides (60) a loop.
  const want = 2 * stride * r.scale;
  assert.ok(Math.abs(r.travel - want) / want < 0.15, `in-place ground ${r.travel} vs ${want.toFixed(1)}`);
  assert.ok(r.notes.some((n) => /in place/.test(n)), 'says it was done in place');
  console.log('stick-import: in-place ground ok');
}
// A Pivot walk (8 keyframes eased over 4 frames each, side-drawn, facing left),
// read through python3 and the vendored codec.
{
  const has = require('child_process').spawnSync(process.env.PYTHON || 'python3', ['--version']).status === 0;
  if (!has) console.log('stick-import: no python3, Pivot skipped');
  else {
    const b = M.loadStick(path.join(__dirname, 'fixtures', 'pivot-walk.piv'));
    assert.strictEqual(b.stick.format, 'Pivot');
    assert.strictEqual(b.frames, 33, `33 frames (${b.frames})`);
    assert.strictEqual(b.stick.facing, 'left');
    assert.deepStrictEqual([b.stick.body.legL.length, b.stick.body.armL.length, b.stick.body.head.length], [2, 2, 1]);
    const rs = M.bvhRoles(b), p0 = M.pose(b, 0);
    assert.ok(p0[rs.head][1] > p0[rs.hips][1] + 40, 'y up');
    console.log('stick-import: Pivot ok');
  }
}
console.log('stick-import: ok');
