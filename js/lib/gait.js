// Walk and run cycles that keep the feet planted.
//
// A foot spends part of each cycle on the ground (stance) and the rest in the
// air (swing). While it's down it must move against the direction of travel at
// exactly the ground speed, in a straight line: any easing there reads as the
// foot sliding. In the air it swings forward, lifts and lands; it leaves and
// lands at the ground speed too, so there's no hitch at either end.
//
// Everything here is a function of u, the cycle's progress (0..1), turned into
// keys by `cycle`. Foot A is forward and lands at u = 0; foot B half a cycle later.
'use strict';

const TAU = Math.PI * 2;
const wrap = (u) => ((u % 1) + 1) % 1;

// A periodic function of u (0..1) as keys, one per sample, joined linearly.
// The last key repeats the first, so a loop never jumps.
function cycle(n, fn, digits = 3) {
  const out = [];
  const r = (v) => +v.toFixed(digits);
  for (let i = 0; i <= n; i++) out.push({ t: i / n, v: r(fn(i === n ? 0 : i / n)), ease: 'linear' });
  return out;
}

// One foot. sweep: half the distance the foot travels along the ground while
// it's down (so the ground moves 2 * sweep per step); stance: the share of the
// cycle on the ground (a walk ~0.6, a run ~0.35, which leaves both feet in the
// air between steps); lift: how high it rises. Returns {along, lift, phase}:
// along > 0 is ahead of the body; lift >= 0 (subtract it for screen y);
// phase 'down' | 'air' and s, the progress through that phase.
function foot(u, { sweep, stance = 0.6, lift = 2 }) {
  if (u < stance) return { along: sweep - (2 * sweep * u) / stance, lift: 0, phase: 'down', s: u / stance };
  const s = (u - stance) / (1 - stance);
  // Cubic Hermite from -sweep to +sweep that starts and ends at the ground's speed.
  const m = (-2 * sweep * (1 - stance)) / stance;
  const h00 = 2 * s ** 3 - 3 * s ** 2 + 1, h10 = s ** 3 - 2 * s ** 2 + s, h01 = -2 * s ** 3 + 3 * s ** 2, h11 = s ** 3 - s ** 2;
  const along = h00 * -sweep + h10 * m + h01 * sweep + h11 * m;
  // Up quickly, a flat top, down quickly: a foot eased onto the ground skates.
  return { along, lift: lift * Math.sin(Math.PI * s) ** 0.7, phase: 'air', s };
}

// The body's bob: two per cycle. Walk: lowest just after each contact ("down"),
// highest as the legs pass. Run: lowest mid-stance, highest in the air.
const bob = (u, { amount, run = false, stance = 0.6 }) => {
  const low = run ? stance / 2 : 0.06;
  return (amount / 2) * (1 + Math.cos(2 * TAU * (u - low)));
};

// An arm (or anything that swings) a little behind the legs: +1 is fully
// forward. Forward when the opposite foot is forward (foot B, so u = 0.5 + lag).
const armSwing = (u, { lag = 0.04, opposite = true } = {}) => Math.cos(TAU * (u - (opposite ? 0.5 : 0) - lag));

// Follow-through: the same looping motion a little later (and bigger or
// smaller). A tail, an ear, hair or a scarf trails what it hangs from:
//   tail: { rot: lag(body.rot, 0.1, { gain: 1.6 }) }
// delay: a fraction of the cycle (0.05-0.15 reads as a beat behind); keys or
// a number; frames: the state's length (for the keys' timing), default 48.
function lag(value, delay, { gain = 1, offset = 0, frames = 48, n = 48 } = {}) {
  if (typeof value === 'number') return value * gain + offset;
  const { valueAt } = require('./svg');
  return cycle(n, (u) => valueAt(value, wrap(u - delay), frames) * gain + offset);
}

module.exports = { cycle, foot, bob, armSwing, lag, wrap, TAU };
