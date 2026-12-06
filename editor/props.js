// A layer's Transform properties, After Effects' way, on rigkit's channels:
//   Position (x, y: offset from where it's drawn, rig units), Scale (sx, sy, as
//   %), Rotation (rot, degrees), Opacity (opacity, as %). Anchor Point is the
//   part's pivot (the Rig tab's joints, edits/pivots.json): it isn't animated.
// A channel in a state is held (a number: the stopwatch is off) or keyed
// ([{t, v, ease}]: the stopwatch is on). Editing a value:
//   stopwatch on  -> a key at the playhead (added, or the one there changed)
//   stopwatch off -> the held value, no key; with Auto-key, the stopwatch goes
//                    on with one key at the playhead.
// Turning the stopwatch on keys the value at the playhead; off drops the keys
// and holds the value at the playhead.
// Shared by the studio (editor/studio.html, as window.rigkitProps) and the CLI
// (rigkit anim <char> set | stopwatch), so both edit the same way.
(function (root, make) {
  if (typeof module === 'object' && module.exports) module.exports = make();
  else root.rigkitProps = make();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';
  const PROPS = [
    { id: 'position', label: 'Position', key: 'P', chans: ['x', 'y'], unit: '', scale: 1, step: 0.1, title: 'Position: offset from where the part is drawn, in rig units (x right, y down)' },
    { id: 'scale', label: 'Scale', key: 'S', chans: ['sx', 'sy'], unit: '%', scale: 100, step: 1, title: 'Scale, in % (100 = as drawn); the chain keeps X and Y together' },
    { id: 'rotation', label: 'Rotation', key: 'R', chans: ['rot'], unit: '°', scale: 1, step: 1, title: 'Rotation about the anchor point, in degrees (clockwise)' },
    { id: 'opacity', label: 'Opacity', key: 'T', chans: ['opacity'], unit: '%', scale: 100, step: 1, title: 'Opacity, in % (0 = hidden)' },
  ];
  const CHANNELS = ['x', 'y', 'sx', 'sy', 'rot', 'opacity'];
  const EASES = ['inout', 'in', 'out', 'linear', 'hold'];
  const REST = { rot: 0, x: 0, y: 0, sx: 1, sy: 1, opacity: 1 };
  const propOf = (idOrChan) => PROPS.find((p) => p.id === idOrChan || p.chans.includes(idOrChan)) || null;

  // Easing as the build plays it (CSS cubic-beziers; hold = a step).
  const BEZ = { inout: [0.42, 0, 0.58, 1], in: [0.42, 0, 1, 1], out: [0, 0, 0.58, 1] };
  function bez([x1, y1, x2, y2], x) {
    const f = (t, a, b) => 3 * a * t * (1 - t) ** 2 + 3 * b * t * t * (1 - t) + t ** 3;
    let lo = 0, hi = 1, t = x;
    for (let i = 0; i < 25; i++) { const v = f(t, x1, x2) - x; if (Math.abs(v) < 1e-5) break; if (v > 0) hi = t; else lo = t; t = (lo + hi) / 2; }
    return f(t, y1, y2);
  }
  // A channel's value at t (0..1): held, keyed, or (undefined) at rest.
  function valueAt(ks, t, chan) {
    if (ks === undefined || ks === null) return REST[chan] ?? 0;
    if (typeof ks === 'number') return ks;
    if (!ks.length) return REST[chan] ?? 0;
    if (t <= ks[0].t) return ks[0].v;
    for (let i = 0; i < ks.length - 1; i++) {
      const a = ks[i], b = ks[i + 1];
      if (t > b.t) continue;
      if (a.ease === 'hold') return t < b.t ? a.v : b.v;
      const u = (t - a.t) / (b.t - a.t || 1);
      return a.v + (b.v - a.v) * (a.ease === 'linear' ? u : bez(BEZ[a.ease] || BEZ.inout, u));
    }
    return ks[ks.length - 1].v;
  }
  const keyed = (v) => Array.isArray(v) && v.length > 0;
  const round = (v) => +(+v).toFixed(4);
  const snap = (t, frames) => Math.max(0, Math.min(1, Math.round(t * frames) / frames));
  const near = (a, b, frames) => Math.abs(a - b) < 0.5 / frames;

  // A key at t (snapped to a frame): the one there takes the value, or a new one.
  function keyAt(ks, t, v, frames, ease) {
    t = snap(t, frames);
    const out = ks.map((k) => ({ ...k }));
    const at = out.find((k) => near(k.t, t, frames));
    if (at) { at.v = round(v); if (ease) at.ease = ease; }
    else out.push({ t, v: round(v), ...(ease && ease !== 'inout' ? { ease } : {}) });
    return out.sort((a, b) => a.t - b.t);
  }
  // A new value for a channel at the playhead. -> the channel's new value.
  function setValue(cur, { t = 0, v, frames = 60, autokey = false }) {
    if (!Number.isFinite(+v)) throw new Error('a number, please');
    if (keyed(cur)) return keyAt(cur, t, +v, frames);
    if (autokey) return [{ t: snap(t, frames), v: round(v) }];
    return round(v);
  }
  // The stopwatch. on: one key, the value at the playhead; off: no keys, the
  // value at the playhead held. -> {value, removed: keys dropped}
  function stopwatch(cur, on, { t = 0, frames = 60, chan } = {}) {
    const now = round(valueAt(cur, t, chan));
    if (on) return { value: keyed(cur) ? cur : [{ t: snap(t, frames), v: now }], removed: 0 };
    return { value: now, removed: keyed(cur) ? cur.length : 0 };
  }
  // Linked scale: Y follows X's ratio (both from the same value when one is 0).
  function linkedScale(sx, sy, nextSx) {
    if (Math.abs(sx) < 1e-9) return nextSx;
    return round(sy * (nextSx / sx));
  }
  // The keys of a property's channels at t: added (at the value there) if none,
  // removed if there are (AE's diamond between the key arrows). -> {chan: value}
  function toggleKey(chs, t, frames) {
    const out = {};
    const has = Object.values(chs).some((c) => keyed(c) && c.some((k) => near(k.t, snap(t, frames), frames)));
    for (const [chan, cur] of Object.entries(chs)) {
      if (has) {
        if (!keyed(cur)) { out[chan] = cur; continue; }
        const left = cur.filter((k) => !near(k.t, snap(t, frames), frames));
        out[chan] = left.length ? left : round(valueAt(cur, t, chan)); // the last key gone: held
      } else out[chan] = keyed(cur) ? keyAt(cur, t, valueAt(cur, t, chan), frames) : [{ t: snap(t, frames), v: round(valueAt(cur, t, chan)) }];
    }
    return out;
  }
  // The key times of a property's channels, sorted and merged (one per frame).
  function keyTimes(chs, frames) {
    const ts = [];
    for (const c of Object.values(chs)) if (keyed(c)) for (const k of c) if (!ts.some((x) => near(x, k.t, frames))) ts.push(k.t);
    return ts.sort((a, b) => a - b);
  }
  const prevKey = (ts, t, frames) => [...ts].reverse().find((x) => x < t - 0.5 / frames);
  const nextKey = (ts, t, frames) => ts.find((x) => x > t + 0.5 / frames);
  // Shown value <-> channel value (% for scale and opacity).
  const show = (prop, v) => round(v * prop.scale);
  const unshow = (prop, v) => round(+v / prop.scale);

  // After Effects' keyframe assistants on rigkit's easing. A key's ease is its
  // outgoing segment's, which slows leaving the key, arriving at the next, both
  // or neither: in = slow leaving (CSS ease-in), out = slow arriving, inout =
  // both, linear = neither, hold = a step. The assistants act on one key's sides:
  //   easy    (F9)              slow arriving at the key and slow leaving it
  //   easeIn  (Shift+F9)        slow arriving (Easy Ease In: the segment before)
  //   easeOut (Ctrl/Cmd+Shift+F9) slow leaving (Easy Ease Out: the segment after)
  //   linear                    neither side
  //   hold    (Ctrl/Cmd+Alt+H)  holds until the next key (again: back to linear)
  // ks: a channel's keys; idx: the keys' indexes. -> new keys
  const SIDES = { inout: [true, true], in: [true, false], out: [false, true], linear: [false, false], hold: [false, false] };
  const ASSISTS = ['easy', 'easeIn', 'easeOut', 'linear', 'hold'];
  const easeOf = (leave, arrive) => (leave && arrive ? 'inout' : leave ? 'in' : arrive ? 'out' : 'linear');
  function easeKeys(ks, idx, mode) {
    if (!ASSISTS.includes(mode)) throw new Error(`"${mode}": easy, easeIn, easeOut, linear or hold`);
    const out = ks.map((k) => ({ ...k }));
    const sides = (k) => SIDES[k.ease || 'inout'] || SIDES.inout;
    const leave = (k, on) => { k.ease = easeOf(on, sides(k)[1]); };
    const arrive = (k, on) => { k.ease = easeOf(sides(k)[0], on); };
    const last = out.length - 1; // no segment after it: its ease plays no part
    const allHold = idx.every((i) => i >= last || (out[i] && out[i].ease === 'hold'));
    for (const i of idx) {
      if (!out[i]) continue;
      if (mode === 'hold') { if (i < last) out[i].ease = allHold ? 'linear' : 'hold'; continue; }
      if (i > 0 && mode !== 'easeOut') arrive(out[i - 1], mode !== 'linear');
      if (mode !== 'easeIn' && i < last) leave(out[i], mode !== 'linear');
    }
    for (const k of out) if (k.ease === 'inout') delete k.ease;
    return out;
  }
  return { PROPS, CHANNELS, EASES, ASSISTS, REST, propOf, valueAt, keyed, keyAt, setValue, stopwatch, linkedScale, toggleKey, keyTimes, prevKey, nextKey, show, unshow, snap, easeKeys };
});
