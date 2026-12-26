// Planted feet: where the person's foot stood still the character's does, and
// an arm that leaves the picture hangs at rest instead of flailing.
'use strict';
const assert = require('assert');
const R = require('../js/lib/reach');
const { plant, contacts } = require('../js/lib/plant');
const T = require('../js/lib/posetake');

const rect = (x0, y0, x1, y1) => ({ kind: 'svg', paths: [{ closed: true, start: [x0, y0], segs: [{ p: [x1, y0] }, { p: [x1, y1] }, { p: [x0, y1] }] }] });
const part = (name, pivot, shapes, children = []) => ({ kind: 'part', name, pivot, children: [...shapes, ...children] });
const leg = (s, x) => part(`leg${s}`, [x, 50], [rect(x - 1, 50, x + 1, 70)], [part(`shin${s}`, [x, 70], [rect(x - 1, 70, x + 1, 90)], [part(`foot${s}`, [x, 90], [rect(x - 2, 90, x + 6, 93)])])]);
const root = part('rig', [50, 100], [], [part('body', [50, 50], [rect(45, 20, 55, 50)], [leg('L', 46), leg('R', 54)])]);
const roles = Object.fromEntries(['L', 'R'].flatMap((s) => [[`leg${s}`, { role: 'thigh', side: s }], [`shin${s}`, { role: 'shin', side: s }], [`foot${s}`, { role: 'foot', side: s }]]).concat([['body', { role: 'hips', side: '' }]]));
const geo = R.geometry(root), PR = require('../editor/props');
const ankle = (keys, s, t) => {
  const v = (p, c) => ((keys[p] || {})[c] === undefined ? 0 : PR.valueAt(keys[p][c], t, c));
  let M = R.ID;
  for (const p of ['body', `leg${s}`, `shin${s}`]) { const a = v(p, 'rot') * Math.PI / 180, c = Math.cos(a), n = Math.sin(a), q = geo[p].pivot; M = R.mul(M, [c, n, -n, c, q[0] - c * q[0] + n * q[1] + v(p, 'x'), q[1] - n * q[0] - c * q[1] + v(p, 'y')]); }
  return R.app(M, geo[`foot${s}`].pivot);
};
const spread = (keys, s, a, b, slide = 0) => { const ps = []; for (let t = a; t <= b; t += 0.02) { const p = ankle(keys, s, t); ps.push([p[0] + slide * t, p[1]]); } return Math.max(...[0, 1].map((d) => Math.max(...ps.map((p) => p[d])) - Math.min(...ps.map((p) => p[d])))); };

// 2 s: the left foot stands all along; the right lifts and steps in the middle.
const fps = 30, N = 61;
const positions = Array.from({ length: N }, (_, i) => {
  const t = i / fps, u = Math.max(0, Math.min(1, (t - 0.7) / 0.6)), up = Math.sin(u * Math.PI) * 0.3;
  const j = Math.sin(i * 2.1) * 0.004; // the tracker's shake
  return [[-0.1, 0.9, 0], [-0.1, 0.45, 0], [-0.1 + j, j, 0], [0.1, 0.9, 0], [0.1 + u * 0.3, 0.45, 0], [0.1 + u * 0.4, up - j, 0]];
});
const legs = { L: [0, 1, 2], R: [3, 4, 5] };
const c = contacts(positions.map((p) => p[5]), 0.9, fps);
assert.strictEqual(c.length, 2, JSON.stringify(c));
assert.ok(c[0][1] < 0.95 && c[1][0] > 1.05, JSON.stringify(c));
// Copied angles: both legs sway while the body bobs.
const sway = (amp) => Array.from({ length: 61 }, (_, i) => ({ t: +(i / 60).toFixed(4), v: Math.sin(i / 5) * amp, ease: 'linear' }));
const fresh = () => ({ body: { y: sway(1.5), x: sway(1) }, legL: { rot: sway(6) }, shinL: { rot: sway(4) }, legR: { rot: sway(6) }, shinR: { rot: sway(4) } });
const before = fresh(), keys = fresh();
const r = plant(keys, { positions, fps, legs, span: [0, 2], frames: 120, roles, root });
assert.ok(r.planted.L > 0.95 && r.planted.R > 0.4 && r.planted.R < 0.85, JSON.stringify(r.planted));
assert.ok(spread(before, 'L', 0, 1) > 2.5, 'it slid before');
assert.ok(spread(keys, 'L', 0, 1) < Math.min(1, spread(before, 'L', 0, 1) / 3), `the standing foot holds: ${spread(keys, 'L', 0, 1)}`);
assert.ok(spread(keys, 'R', 0, 0.25) < 1 && spread(keys, 'R', 0.75, 1) < 1);
assert.ok(Math.abs(keys.legR.rot[30].v - before.legR.rot[30].v) < 0.05, 'in the air, its own angles');
// The foot stays flat: its turns add up to a steady angle.
const flat = [5, 20, 40].map((i) => keys.legL.rot[i].v + keys.shinL.rot[i].v + keys.footL.rot[i].v);
assert.ok(Math.max(...flat) - Math.min(...flat) < 0.2, `flat: ${flat}`);
// A side view: the planted foot goes back with the ground.
const side = fresh(); plant(side, { positions, fps, legs, span: [0, 2], frames: 120, roles, root, travel: 8 });
assert.ok(spread(side, 'L', 0.1, 0.9, 8) < 1.2, `with the ground: ${spread(side, 'L', 0.1, 0.9, 8)}`);
// A loop still closes.
const lp = fresh(); for (const p of Object.values(lp)) for (const k of Object.values(p)) k[60].v = k[0].v;
plant(lp, { positions, fps, legs, span: [0, 2], frames: 120, roles, root, loop: true });
for (const p of ['legL', 'shinL', 'legR', 'shinR']) assert.ok(Math.abs(lp[p].rot[0].v - lp[p].rot[60].v) < 0.05, p);
// Always moving: nothing held, nothing touched.
const free = fresh(); const none = plant(free, { positions: positions.map((p, i) => p.map((q) => [q[0] + i * 0.05, q[1], 0])), fps, legs, span: [0, 2], frames: 120, roles, root });
assert.deepStrictEqual([none.planted, free], [{}, fresh()]);

// The left arm raised to the side; its hand and elbow leave the picture for a
// second, where the tracker throws them about.
const person = (i) => {
  const im = Array.from({ length: 33 }, () => [0.7, 0.5]);
  const put = (k, x, y) => { im[k] = [x, y]; };
  put(0, 0.7, 0.2); put(7, 0.73, 0.2); put(8, 0.67, 0.2); put(11, 0.8, 0.35); put(12, 0.6, 0.35); put(23, 0.76, 0.65); put(24, 0.64, 0.65); put(25, 0.76, 0.8); put(26, 0.64, 0.8); put(27, 0.76, 0.95); put(28, 0.64, 0.95); put(31, 0.77, 0.97); put(32, 0.63, 0.97);
  put(14, 0.58, 0.48); put(16, 0.58, 0.6); put(20, 0.58, 0.63);
  if (i >= 40 && i < 70) { const j = i % 2 ? 0.3 : -0.3; put(13, 1.05, 0.35 + j); put(15, 1.2, 0.35 - j); put(19, 1.25, 0.35 + j); } else { put(13, 0.88, 0.35); put(15, 0.96, 0.35); put(19, 0.98, 0.35); }
  return { t: i / 30, i: im, w: im.map(([x, y]) => [(x - 0.7) * 1.6, (y - 0.65) * 1.6, 0, 0.9]) };
};
const sk = T.skeleton({ 'rigkit-pose': 1, fps: 30, width: 100, height: 100, frames: Array.from({ length: 110 }, (_, i) => person(i)) });
const id = (n) => sk.joints.findIndex((j) => j.name === n);
const armDir = (f) => { const a = sk.positions[f][id('LeftArm')], b = sk.positions[f][id('LeftForeArm')]; const d = [b[0] - a[0], b[1] - a[1]], n = Math.hypot(...d); return d.map((v) => v / n); };
assert.ok(armDir(20)[0] > 0.95, 'raised while seen');
for (let f = 52; f <= 58; f++) assert.ok(armDir(f)[1] < -0.95, `hangs while out of the picture (${f}: ${armDir(f)})`);
assert.ok(armDir(90)[0] > 0.95, 'back up when it is back');
for (let f = 21; f < 100; f++) { const a = armDir(f - 1), b = armDir(f); assert.ok(a[0] * b[0] + a[1] * b[1] > 0.9, `no jumps (${f})`); }
assert.ok(sk.take.notes.some((n) => /left arm left the picture for 1/.test(n)), sk.take.notes.join('; '));
console.log('plant ok');
