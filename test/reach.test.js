// Reaching: a short-armed, big-headed figure's hands land on its head where
// the person's did (copying angles alone leaves them at the chin).
'use strict';
const assert = require('assert');
const R = require('../js/lib/reach');

// Two-bone solve reaches a point in range, elbow on the side it was.
{
  const S = [0, 0], T = [3, 4];
  const [u, v] = R.solve(S, T, 3, 3, 0);
  const E = [3 * Math.cos(u * Math.PI / 180), 3 * Math.sin(u * Math.PI / 180)];
  const H = [E[0] + 3 * Math.cos(v * Math.PI / 180), E[1] + 3 * Math.sin(v * Math.PI / 180)];
  assert.ok(Math.hypot(H[0] - 3, H[1] - 4) < 1e-3, 'the hand reaches the target');
}

// A figure: torso, a big head (radius 20 at [50, 20]), short arms from the shoulders at y 45.
const rect = (x0, y0, x1, y1) => ({ kind: 'svg', paths: [{ closed: true, start: [x0, y0], segs: [{ p: [x1, y0] }, { p: [x1, y1] }, { p: [x0, y1] }] }] });
const part = (name, pivot, shapes, children = []) => ({ kind: 'part', name, pivot, children: [...shapes, ...children] });
const root = part('rig', [50, 100], [], [part('torso', [50, 80], [rect(48, 40, 52, 80)], [
  part('head', [50, 40], [rect(30, 0, 70, 40)]),
  part('armL', [46, 45], [rect(45, 45, 47, 58)], [part('foreL', [46, 58], [rect(45, 58, 47, 70)])]),
  part('armR', [54, 45], [rect(53, 45, 55, 58)], [part('foreR', [54, 58], [rect(53, 58, 55, 70)])]),
])]);
const roles = { armL: { role: 'arm', side: 'L' }, foreL: { role: 'forearm', side: 'L' }, armR: { role: 'arm', side: 'R' }, foreR: { role: 'forearm', side: 'R' }, head: { role: 'head', side: '' }, torso: { role: 'spine', side: '' } };

// The person (picture 0..1, square): head between the ears at y 0.3, both
// wrists on top of the head, shoulders at y 0.5.
const pts = Array.from({ length: 33 }, () => [0.5, 0.5]);
const set = (k, x, y) => { pts[k] = [x, y]; };
set(7, 0.45, 0.3); set(8, 0.55, 0.3); // ears (the person's left ear is picture right of the right one: mirrored, fine)
set(11, 0.6, 0.5); set(12, 0.4, 0.5); // shoulders
set(15, 0.52, 0.24); set(16, 0.48, 0.24); set(19, 0.52, 0.22); set(20, 0.48, 0.22); // hands on top of the head
const take = { fps: 30, width: 100, height: 100, frames: Array.from({ length: 30 }, (_, k) => ({ t: k / 30, i: pts })) };

// The copied angles: arms hanging (rot 0) -> hands far below the head.
const keys = { armL: { rot: 0 }, foreL: { rot: 0 }, armR: { rot: 0 }, foreR: { rot: 0 } };
const r = R.reach(keys, { take, span: [0, 0.97], frames: 58, roles, root });
assert.ok(r.contacts.head > 0.9, 'a hand on the head the whole time');
assert.ok(r.notes.some((n) => /touches/.test(n)));

// Where the hands end up: forward kinematics from the keyed angles.
const geo = R.geometry(root);
for (const [arm, fore] of [['armL', 'foreL'], ['armR', 'foreR']]) {
  const g = R.armOf(geo, arm, fore);
  const rA = keys[arm].rot[10].v, rF = keys[fore].rot[10].v;
  const up = (g.restA + rA) * Math.PI / 180, fo = (g.restF + rA + rF) * Math.PI / 180;
  const H = [g.S[0] + g.a * Math.cos(up) + g.b * Math.cos(fo), g.S[1] + g.a * Math.sin(up) + g.b * Math.sin(fo)];
  // The head is 0..40 high; the arms (25 long, from y 45) reach y 20 at most:
  // the hand gets as high as it can, near the head's middle, not left at the hip.
  assert.ok(H[1] < 25, `${arm}: the hand goes up to the head (y ${H[1].toFixed(1)})`);
  assert.ok(Math.abs(H[0] - 50) < 12, `${arm}: and over it (x ${H[0].toFixed(1)})`);
}

// Nothing near the head or each other: the keys are left alone.
const far = pts.map((p) => p.slice()); far[15] = far[19] = [0.75, 0.8]; far[16] = far[20] = [0.25, 0.8];
const k2 = { armL: { rot: 5 }, foreL: { rot: 0 }, armR: { rot: -5 }, foreR: { rot: 0 } };
const r2 = R.reach(k2, { take: { ...take, frames: take.frames.map((f) => ({ ...f, i: far })) }, span: [0, 0.97], frames: 58, roles, root });
assert.strictEqual(r2.notes.length, 0);
assert.strictEqual(k2.armL.rot, 5, 'untouched');
// Hands on the hips: a figure with legs; the person's wrists at their hips.
{
  const legs = [part('legL', [47, 80], [rect(46, 80, 48, 92)], [part('shinL', [47, 92], [rect(46, 92, 48, 104)])]), part('legR', [53, 80], [rect(52, 80, 54, 92)], [part('shinR', [53, 92], [rect(52, 92, 54, 104)])])];
  const root2 = { ...root, children: [...root.children, ...legs] };
  const roles2 = { ...roles, legL: { role: 'thigh', side: 'L' }, shinL: { role: 'shin', side: 'L' }, legR: { role: 'thigh', side: 'R' }, shinR: { role: 'shin', side: 'R' } };
  const q = pts.map((p) => p.slice());
  q[23] = [0.56, 0.8]; q[24] = [0.44, 0.8]; // hips (the person's left on picture right)
  q[15] = q[19] = [0.6, 0.78]; q[16] = q[20] = [0.4, 0.78]; // hands at the hips
  const k3 = { armL: { rot: 0 }, foreL: { rot: 0 }, armR: { rot: 0 }, foreR: { rot: 0 } };
  const r3 = R.reach(k3, { take: { ...take, frames: take.frames.map((f) => ({ ...f, i: q })) }, span: [0, 0.97], frames: 58, roles: roles2, root: root2 });
  assert.ok(r3.contacts.hip > 0.9, 'hands on the hips');
  assert.ok(!r3.contacts.head, 'not the head');
  const g = R.armOf(R.geometry(root2), 'armL', 'foreL');
  const rA = k3.armL.rot[5].v, rF = k3.foreL.rot[5].v;
  const up = (g.restA + rA) * Math.PI / 180, fo = (g.restF + rA + rF) * Math.PI / 180;
  const H = [g.S[0] + g.a * Math.cos(up) + g.b * Math.cos(fo), g.S[1] + g.a * Math.sin(up) + g.b * Math.sin(fo)];
  assert.ok(H[0] < 47 && H[1] > 60, `the left hand goes down and out to the left hip (${H.map((v) => v.toFixed(1))})`);
}
// From the side: a person filmed in profile (facing picture left) with a hand
// on their face; the character faces right, and its hand lands in front of its face.
const handOf = (keys, arm, fore, k) => {
  const g = R.armOf(geo, arm, fore), up = (g.restA + keys[arm].rot[k].v) * Math.PI / 180, fo = (g.restF + keys[arm].rot[k].v + keys[fore].rot[k].v) * Math.PI / 180;
  return [g.S[0] + g.a * Math.cos(up) + g.b * Math.cos(fo), g.S[1] + g.a * Math.sin(up) + g.b * Math.sin(fo)];
};
{
  const p = Array.from({ length: 33 }, () => [0.5, 0.5]), w = Array.from({ length: 33 }, () => [0, 0, 0, 1]);
  const at = (k, x, y, vis = 1, z = 0) => { p[k] = [x, y]; w[k] = [x - 0.5, y - 0.7, z, vis]; };
  at(0, 0.42, 0.31); at(7, 0.5, 0.3); at(8, 0.5, 0.3, 0.1); at(9, 0.43, 0.35); at(10, 0.43, 0.35, 0.1);
  at(11, 0.5, 0.45); at(12, 0.5, 0.45, 0.1); at(23, 0.5, 0.7); at(24, 0.5, 0.7, 0.1);
  at(13, 0.45, 0.45); at(15, 0.42, 0.36); at(19, 0.42, 0.34); at(16, 0.5, 0.72, 0.1); at(20, 0.5, 0.74, 0.1);
  const t2 = { fps: 30, width: 100, height: 100, facing: 0.05, frames: Array.from({ length: 30 }, (_, k) => ({ t: k / 30, i: p, w })) };
  const k2 = { armL: { rot: 0 }, foreL: { rot: 0 }, armR: { rot: 0 }, foreR: { rot: 0 } };
  const r2 = R.reach(k2, { take: t2, span: [0, 0.97], frames: 58, roles, root, side: true });
  assert.ok(r2.contacts.face > 0.9 || r2.contacts.head > 0.9, JSON.stringify(r2.contacts));
  const H = handOf(k2, 'armL', 'foreL', 10);
  assert.ok(H[0] > 50, `in front of the face, not behind it: ${H}`);
  assert.ok(H[1] < 45, `up at the head: ${H}`);
  assert.ok(Math.abs(k2.armR.rot[10].v) < 1, 'the hidden arm keeps its angles');
  // Facing left, the mirror of it.
  const k3 = { armL: { rot: 0 }, foreL: { rot: 0 }, armR: { rot: 0 }, foreR: { rot: 0 } };
  R.reach(k3, { take: t2, span: [0, 0.97], frames: 58, roles, root, side: true, facing: 'left' });
  assert.ok(handOf(k3, 'armL', 'foreL', 10)[0] < 50, 'the other way round');
  // Filmed face on, onto the side view: in front too (from the depth).
  const p4 = Array.from({ length: 33 }, () => [0.5, 0.5]), w4 = p4.map(() => [0, 0, 0, 1]);
  const a4 = (k, x, y, z) => { p4[k] = [x, y]; w4[k] = [x - 0.5, y - 0.7, z, 1]; };
  a4(0, 0.5, 0.31, -0.1); a4(7, 0.55, 0.3, 0); a4(8, 0.45, 0.3, 0); a4(9, 0.51, 0.35, -0.1); a4(10, 0.49, 0.35, -0.1);
  a4(11, 0.6, 0.45, 0); a4(12, 0.4, 0.45, 0); a4(23, 0.56, 0.7, 0); a4(24, 0.44, 0.7, 0); a4(15, 0.51, 0.36, -0.14); a4(19, 0.5, 0.34, -0.14); a4(16, 0.38, 0.72, 0); a4(20, 0.38, 0.74, 0);
  const k4 = { armL: { rot: 0 }, foreL: { rot: 0 }, armR: { rot: 0 }, foreR: { rot: 0 } };
  R.reach(k4, { take: { ...t2, facing: 0.98, frames: t2.frames.map(() => ({ i: p4, w: w4 })) }, span: [0, 0.97], frames: 58, roles, root, side: true });
  const H4 = handOf(k4, 'armL', 'foreL', 10);
  assert.ok(H4[0] > 50 && H4[1] < 45, `from the front onto the side: ${H4}`);
}

console.log('reach ok');
