// Timing tables (timing.js) and timing from a reference clip (clip.js): the
// rows and their edits, the fitting on synthetic motion, tracking on
// synthetic frames, and the CLI (timing, timing-set, from-clip) on a
// temporary copy of the repo. from-clip's end-to-end part needs ffmpeg; it's
// skipped (and says so) without it.
//   node test/timing.test.js
'use strict';
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const ROOT = path.join(__dirname, '..');
const T = require('../js/lib/timing');
const C = require('../js/lib/clip');
const near = (a, b, tol, what) => assert.ok(Math.abs(a - b) <= tol, `${what}: ${a} isn't within ${tol} of ${b}`);

// ---- 1. Rows and edits -------------------------------------------------------------
const entry = { frames: 60, parts: { arm: { rot: [{ t: 0, v: 0 }, { t: 0.5, v: 90, ease: 'out' }, { t: 1, v: 0 }], x: 4 } } };
let rows = T.table(entry);
assert.deepStrictEqual(rows.map((r) => [r.channel, r.segment, r.start, r.duration, r.from, r.to, r.easing]), [
  ['rot', 1, 0, 30, 0, 90, 'inout'], ['rot', 2, 30, 30, 90, 0, 'out'], ['x', 0, 0, 60, 4, 4, 'held'],
]);
// Duration: the segment's end moves; easing, from and to.
let ks = T.edit(entry.parts.arm.rot, 1, { duration: 20, easing: 'in', to: 80 }, 60);
assert.deepStrictEqual(ks.map((k) => [+(k.t * 60).toFixed(3), k.v, k.ease]), [[0, 0, 'in'], [20, 80, 'out'], [60, 0, undefined]]);
// Moving a segment keeps its length when it can, and never past a neighbour.
ks = T.edit(entry.parts.arm.rot, 2, { start: 40 }, 60);
assert.deepStrictEqual(ks.map((k) => Math.round(k.t * 60)), [0, 40, 60], 'a start is clamped before the next key');
ks = T.edit(entry.parts.arm.rot, 2, { duration: 500 }, 60);
assert.strictEqual(Math.round(ks[2].t * 60), 60, 'a duration stops at the end of the state');
// "inout" is the default: no ease written.
ks = T.edit([{ t: 0, v: 0, ease: 'out' }, { t: 1, v: 1 }], 1, { easing: 'inout' }, 60);
assert.strictEqual(ks[0].ease, undefined);
// A held channel becomes two keys.
ks = T.edit(4, 1, { to: 10 }, 60);
assert.deepStrictEqual(ks.map((k) => [k.t, k.v]), [[0, 4], [1, 10]]);
assert.throws(() => T.edit(entry.parts.arm.rot, 3, { to: 1 }, 60), /no segment 3/);
assert.throws(() => T.edit(entry.parts.arm.rot, 1, { easing: 'bouncy' }, 60), /easing is one of/);
assert.strictEqual(T.frames('500ms'), 30); assert.strictEqual(T.frames('0.5s'), 30); assert.strictEqual(T.frames('12'), 12);
// Review: times that aren't numbers are refused (never a "t": null).
for (const bad of ['abc', true, '', '5x', NaN, undefined]) assert.throws(() => T.frames(bad), /isn't a time/);
for (const k of ['start', 'duration', 'from', 'to']) assert.throws(() => T.edit(entry.parts.arm.rot, 1, { [k]: NaN }, 60), /must be a number/);
assert.throws(() => T.edit(entry.parts.arm.rot, 1, { duration: 0 }, 60), /at least 1 frame/);
assert.throws(() => T.edit(entry.parts.arm.rot, 1.5, { to: 1 }, 60), /no segment 1\.5/);
// Review: keys stay a frame apart; the state's last key stays at its end.
const fr = (ks) => ks.map((k) => +(k.t * 60).toFixed(6));
assert.deepStrictEqual(fr(T.edit(entry.parts.arm.rot, 2, { start: 0 }, 60)), [0, 1, 60]);
assert.deepStrictEqual(fr(T.edit(entry.parts.arm.rot, 2, { start: 60 }, 60)), [0, 59, 60]);
assert.deepStrictEqual(fr(T.edit(entry.parts.arm.rot, 1, { start: 10 }, 60)), [10, 40, 60], 'a middle key moves with its segment');
assert.deepStrictEqual(fr(T.edit(entry.parts.arm.rot, 1, { start: 50 }, 60)), [50, 59, 60], 'and stops a frame before the next');
assert.deepStrictEqual(fr(T.edit(entry.parts.arm.rot, 1, { duration: 90 }, 60)), [0, 59, 60]);
assert.throws(() => T.edit([{ t: 0, v: 0 }, { t: 0.5 / 60, v: 1 }, { t: 1 / 60, v: 0 }, { t: 1.5 / 60, v: 0 }], 2, { start: 0 }, 60), /no room/); // keys closer than a frame (hand-written)
// Review: only the edited keys move onto whole frames.
ks = T.edit([{ t: 0, v: 0 }, { t: 0.123, v: 1 }, { t: 0.5, v: 2 }, { t: 1, v: 0 }], 3, { to: 5, start: 31 }, 60);
assert.deepStrictEqual(ks.map((k) => k.t), [0, 0.123, 31 / 60, 1]);
// Round trip: the rows of the edited keys say what was set.
rows = T.table({ frames: 60, parts: { arm: { rot: T.edit(entry.parts.arm.rot, 1, { duration: 24, easing: 'linear' }, 60) } } });
assert.deepStrictEqual([rows[0].duration, rows[0].easing, rows[1].start, rows[1].duration], [24, 'linear', 24, 36]);

// ---- 2. Fitting synthetic motion -------------------------------------------------------
const fps = 30;
const hold = (n, v) => Array(n).fill(v);
const ease = (name, n, a, b) => Array.from({ length: n + 1 }, (_, i) => a + (b - a) * C.curve(name, i / n));
// A rest, an ease-in-out move 0 -> 40 over 20 frames, a rest, an ease-in move back.
let v = [...hold(10, 0), ...ease('inout', 20, 0, 40), ...hold(15, 40), ...ease('in', 15, 40, 0), ...hold(10, 0)];
let segs = C.fit(v);
assert.strictEqual(segs.length, 2, JSON.stringify(segs));
assert.deepStrictEqual(segs.map((s) => s.easing), ['inout', 'in']);
near(segs[0].start, 10, 1, 'first move start'); near(segs[0].end, 30, 2, 'first move end');
near(segs[0].to, 40, 0.5, 'first move to');
// A damped spring: out to 30, overshooting, swinging and settling.
const zeta = 0.25, w = 2 * Math.PI * 1.6, wd = w * Math.sqrt(1 - zeta * zeta);
v = [...hold(8, 0), ...Array.from({ length: 70 }, (_, i) => { const t = i / fps; return 30 * (1 - Math.exp(-zeta * w * t) * (Math.cos(wd * t) + (zeta / Math.sqrt(1 - zeta * zeta)) * Math.sin(wd * t))); })];
segs = C.fit(v);
assert.strictEqual(segs.length, 1, JSON.stringify(segs));
assert.ok(segs[0].overshoot > 0.3 && segs[0].overshoot < 0.6, `overshoot ${segs[0].overshoot}`);
assert.ok(segs[0].spring && segs[0].spring.oscillations >= 2, JSON.stringify(segs[0].spring));
near(segs[0].spring.damping, zeta, 0.08, 'spring damping');
// Rows (60 fps, scaled) and keys through the peak and swings.
rows = C.rows(segs, fps, v, { scale: 0.5, base: 10, part: 'arm', channel: 'rot' });
assert.strictEqual(rows[0].start, 16); assert.strictEqual(rows[0].from, 10);
near(rows[0].to, 25, 0.3, 'scaled end value');
assert.ok(rows[0].overshoot && rows[0].spring && rows[0].peak.value > 25);
ks = C.keysOf(segs, fps, v, 240, { scale: 0.5, base: 10 });
assert.strictEqual(ks[0].t, 0); assert.strictEqual(ks[0].ease, 'hold'); assert.strictEqual(ks[ks.length - 1].t, 1);
assert.ok(ks.length >= 5, 'keys through the peak and the swings');
for (let i = 1; i < ks.length; i++) assert.ok(ks[i].t > ks[i - 1].t, 'keys in order');
// Review: a move ending on the frame the next starts: one key, with the next move's ease (inout: none, not the "hold").
ks = C.keysOf([{ start: 0, end: 10, from: 0, to: 10, easing: 'out' }, { start: 10, end: 20, from: 10, to: 0, easing: 'inout' }], 30, Array.from({ length: 21 }, (_, i) => (i <= 10 ? i : 20 - i)), 60);
assert.deepStrictEqual(ks, [{ t: 0, v: 0, ease: 'out' }, { t: 0.3333, v: 10 }, { t: 0.6667, v: 0, ease: 'hold' }, { t: 1, v: 0 }]);
ks = C.keysOf([{ start: 0, end: 10, from: 0, to: 10, easing: 'out' }, { start: 10, end: 20, from: 10, to: 0, easing: 'in' }], 30, Array(21).fill(0), 60);
assert.strictEqual(ks[1].ease, 'in');
// Nothing moves: no moves, and the keys hold.
assert.deepStrictEqual(C.fit(hold(30, 5)), []);

// ---- 3. Tracking synthetic frames --------------------------------------------------------
// A textured background and a bright blob; the blob goes round a pivot by +60 degrees (clockwise on screen), easing out.
const W = 160, H = 120, piv = [80, 60], R = 40;
const angle = [...hold(6, 0), ...ease('out', 24, 0, 60), ...hold(10, 60)];
const frames = angle.map((deg) => {
  const f = new Uint8Array(W * H);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) f[y * W + x] = 40 + ((x * 7 + y * 13) % 17);
  const cx = piv[0] + R * Math.cos((deg * Math.PI) / 180), cy = piv[1] + R * Math.sin((deg * Math.PI) / 180);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const d = Math.hypot(x - cx, y - cy); if (d < 6) f[y * W + x] = Math.min(255, 220 - d * 8); }
  return f;
});
let a = C.analyse({ frames, w: W, h: H, k: 1 }, { point: [piv[0] + R, piv[1]], pivot: piv });
assert.strictEqual(a.channel, 'rot');
near(a.values[a.values.length - 1], 60, 2, 'tracked angle');
assert.strictEqual(a.segs.length, 1); assert.strictEqual(a.segs[0].easing, 'out');
assert.ok(a.quality.worstError < 25, JSON.stringify(a.quality)); // below what from-clip calls lost
// Without a pivot: the axis that moved most.
a = C.analyse({ frames, w: W, h: H, k: 1 }, { point: [piv[0] + R, piv[1]] });
assert.strictEqual(a.channel, 'y');
// --point text: pixels or fractions; outside the video is an error.
assert.deepStrictEqual(C.point('0.5,0.25', 640, 480), [320, 120]);
assert.deepStrictEqual(C.point('12,30', 640, 480), [12, 30]);
assert.throws(() => C.point('900,10', 640, 480), /outside/);
// Review: 1 or more is always pixels; percentages say so.
assert.deepStrictEqual(C.point('1,1', 640, 480), [1, 1]);
assert.deepStrictEqual(C.point('1.0,0', 640, 480), [1, 0]);
assert.deepStrictEqual(C.point('50%,25%', 640, 480), [320, 120]);
assert.throws(() => C.point('50%,25', 640, 480), /both in percent/);
assert.throws(() => C.point('1.2.3,4', 640, 480), /x,y/);
// Review: caps, checked before ffmpeg runs.
assert.throws(() => C.extract('none.mp4', { fps: 0 }), /--fps/);
assert.throws(() => C.extract('none.mp4', { fps: 500 }), /--fps/);
assert.throws(() => C.extract('none.mp4', { width: 0 }), /--width/);
assert.throws(() => C.extract('none.mp4', { width: 99999 }), /--width/);
assert.throws(() => C.extract('none.mp4', { from: 3, to: 2 }), /--to comes after/);

// ---- 4. The CLI on a copy of the repo ---------------------------------------------------
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'rigkit-timing-'));
fs.cpSync(ROOT, tmp, { recursive: true, filter: (f) => !/[/\\](\.git|node_modules|\.rigkit|rigkit-verify|rigkit-render)([/\\]|$)/.test(f) });
for (const d of fs.readdirSync(path.join(tmp, 'examples'))) fs.rmSync(path.join(tmp, 'examples', d, 'edits'), { recursive: true, force: true });
const rk = (...args) => {
  const r = spawnSync(process.execPath, [path.join(tmp, 'bin', 'rigkit.js'), ...args], { cwd: tmp, encoding: 'utf8' });
  return { ok: r.status === 0, out: (r.stdout || '') + (r.stderr || '') };
};
const poses = () => JSON.parse(fs.readFileSync(path.join(tmp, 'examples', 'cat', 'edits', 'poses.json'), 'utf8'));
try {
  let r = rk('anim', 'cat', 'timing', 'wave', '--part', 'tail', '--json');
  assert.ok(r.ok, r.out);
  let t = JSON.parse(r.out);
  assert.strictEqual(t.frames, 240);
  assert.deepStrictEqual(t.rows.map((x) => [x.channel, x.segment, x.start, x.duration, x.edited]), [['rot', 1, 0, 120, false], ['rot', 2, 120, 120, false]]);
  r = rk('anim', 'cat', 'timing-set', 'wave', 'tail', 'rot', '1', '--duration', '1s', '--ease', 'out', '--to', '20');
  assert.ok(r.ok, r.out);
  assert.deepStrictEqual(poses().wave.parts.tail.rot.map((k) => [Math.round(k.t * 240), k.v, k.ease || 'inout']), [[0, -8, 'out'], [60, 20, 'inout'], [240, -8, 'inout']]);
  t = JSON.parse(rk('anim', 'cat', 'timing', 'wave', '--part', 'tail', '--json').out);
  assert.deepStrictEqual(t.rows.map((x) => [x.start, x.duration, x.to, x.easing, x.edited]), [[0, 60, 20, 'out', true], [60, 180, -8, 'inout', true]]);
  assert.ok(/give --start, --duration/.test(rk('anim', 'cat', 'timing-set', 'wave', 'tail', 'rot', '1').out));
  // Review: a bad time is refused and nothing is written.
  const before = fs.readFileSync(path.join(tmp, 'examples', 'cat', 'edits', 'poses.json'), 'utf8');
  for (const args of [['--duration', 'abc'], ['--start'], ['--start', '1.5.2'], ['--from', 'x']]) {
    r = rk('anim', 'cat', 'timing-set', 'wave', 'tail', 'rot', '1', ...args);
    assert.ok(!r.ok && /isn't a time|needs a number/.test(r.out), `${args.join(' ')}: ${r.out}`);
  }
  r = rk('anim', 'cat', 'timing-set', 'wave', 'tail', 'rot', '1.5', '--to', '1');
  assert.ok(!r.ok && /no segment 1\.5/.test(r.out), r.out);
  assert.strictEqual(fs.readFileSync(path.join(tmp, 'examples', 'cat', 'edits', 'poses.json'), 'utf8'), before);
  assert.ok(!before.includes('null'));
  assert.ok(/no segment 5/.test(rk('anim', 'cat', 'timing-set', 'wave', 'tail', 'rot', '5', '--to', '1').out));
  assert.ok(/needs --pivot/.test(rk('anim', 'cat', 'from-clip', path.join(tmp, 'package.json'), '--point', '1,1', '--channel', 'rot').out));

  // from-clip end to end: the synthetic frames as a lossless video.
  const ff = spawnSync('ffmpeg', ['-version']);
  if (ff.error && process.env.RIGKIT_REQUIRE_FFMPEG) throw new Error('RIGKIT_REQUIRE_FFMPEG is set but ffmpeg is not on the PATH');
  if (ff.error) console.log('timing: from-clip end to end skipped (no ffmpeg)');
  else {
    console.log('timing: from-clip end to end (ffmpeg)');
    const video = path.join(tmp, 'turn.mkv');
    const raw = Buffer.concat(frames.map((f) => Buffer.from(f)));
    const enc = spawnSync('ffmpeg', ['-v', 'error', '-y', '-f', 'rawvideo', '-pix_fmt', 'gray', '-s', `${W}x${H}`, '-r', '30', '-i', 'pipe:0', '-c:v', 'ffv1', video], { input: raw });
    assert.strictEqual(enc.status, 0, String(enc.stderr));
    r = rk('anim', 'cat', 'from-clip', video, '--point', `${piv[0] + R},${piv[1]}`, '--pivot', piv.join(','), '--json');
    assert.ok(r.ok, r.out);
    const res = JSON.parse(r.out);
    assert.strictEqual(res.clip.frames, frames.length); assert.strictEqual(res.channel, 'rot'); assert.strictEqual(res.moves, 1);
    assert.strictEqual(res.rows[0].easing, 'out'); near(res.rows[0].to, 60, 2, 'clip angle');
    near(res.rows[0].start, 12, 2, 'move start (60 fps frames)');
    r = rk('anim', 'cat', 'from-clip', video, '--point', `${piv[0] + R},${piv[1]}`, '--pivot', piv.join(','), '--apply', '--state', 'wave', '--part', 'tail', '--base', '-8', '--json');
    assert.ok(r.ok, r.out);
    const k = poses().wave.parts.tail.rot;
    assert.deepStrictEqual([k[0].t, k[0].v, k[0].ease], [0, -8, 'hold']);
    near(k[k.length - 1].v, 52, 2, 'keyed end value'); assert.strictEqual(k[k.length - 1].t, 1);
    // Review: a phone clip tagged as turned 90 degrees: its shown size, decoded turned.
    const turned = path.join(tmp, 'turned.mkv');
    assert.strictEqual(spawnSync('ffmpeg', ['-v', 'error', '-y', '-display_rotation', '90', '-i', video, '-c', 'copy', turned]).status, 0);
    const info = C.probe(turned);
    assert.deepStrictEqual([info.width, info.height, info.rotation % 180], [H, W, 90]);
    const ex = C.extract(turned, { width: 320 });
    assert.deepStrictEqual([ex.w, ex.h, ex.frames.length], [H, W, frames.length]);
    assert.throws(() => C.point(`${W - 1},10`, info.width, info.height), /outside/);
    // Only local files: no other protocols.
    assert.throws(() => C.probe('http://127.0.0.1:9/x.mp4'), /couldn't read/);
    assert.ok(/--apply needs --state/.test(rk('anim', 'cat', 'from-clip', video, '--point', '120,60', '--apply', '--part', 'tail').out));
  }
} finally { fs.rmSync(tmp, { recursive: true, force: true }); }
console.log('timing tables and from-clip: ok');
