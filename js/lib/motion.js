// Helpers for writing pose tables.
//
// A channel value is a number (held for the whole state) or a list of keys
// [{t, v, ease}], t from 0 to 1 over the state's length. `ease` shapes the
// segment that STARTS at that key: 'inout' (default), 'linear', 'in', 'out',
// or 'hold' (jump to the next key's value when it comes).
'use strict';
const { swing, keys, repeat } = require('./rml');

// Mirror a pose onto a left (s = 1) and right (s = -1) limb: pair('arm', s => ({rot: s * 40})).
const pair = (name, fn, [l, r] = ['L', 'R']) => ({ [`${name}${l}`]: fn(1), [`${name}${r}`]: fn(-1) });

// Near and far limb of a side view; the far one runs half a cycle behind:
// stride('sLeg', ph => ({rot: swing(1, 24, -24, ph)})).
const stride = (name, fn, [n, f] = ['N', 'F']) => ({ [`${name}${n}`]: fn(0), [`${name}${f}`]: fn(0.5) });

// Combine poses; later channels win.
function merge(...poses) {
  const out = {};
  for (const p of poses) for (const k of Object.keys(p)) out[k] = { ...(out[k] || {}), ...p[k] };
  return out;
}

// Gaits with planted feet (gait.js): cycle(n, u => value) turns a function of the
// cycle's progress into keys; foot(u, {sweep, stance, lift}) is one foot's
// path; bob and armSwing the body's dip and an arm's swing; lag(keys, delay)
// the same motion a beat later, for follow-through (tails, ears, hair).
const { cycle, foot, bob, armSwing, lag } = require('./gait');

module.exports = { swing, keys, repeat, pair, stride, merge, cycle, foot, bob, armSwing, lag };
