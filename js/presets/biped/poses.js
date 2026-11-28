// The biped's pose table: what every part does in every state. Angles in
// degrees (positive = clockwise on screen), offsets in rig units from the
// part's resting place, 60 frames a second. Parts a character doesn't have
// are skipped.
//
// options (per character, from the config):
//   headLimit    how far an upper arm rises before the elbow takes over
//                (default 110; see wideHead below)
//   simpleArms   wave and gesture with the whole arm instead of the forearm
//                (for short arms; the TomStretch mouse uses it)
//   maskPark     how far right a far-arm clip mask rests when not climbing
//                (default 1000; see rigkit.biped.side(far_arm_clip=...))
'use strict';
const { swing, keys, repeat, pair, stride, merge } = require('../../lib/motion');

// Always-on life for front-view states long enough to hold it.
function ambient(frames) {
  const breaths = Math.max(1, Math.round(frames / 156));
  return {
    torso: { sy: swing(breaths, 1, 1.035) },
    tail: { rot: swing(Math.max(1, Math.round(frames / 180)), -8, 12) },
    eyes: { sy: keys([[0, 1, 'hold'], [0.93, 1], [0.96, 0.1], [1, 1]]) },
  };
}

function poses(options = {}) {
  const isMouse = !!options.simpleArms;
  const MASK_PARK = options.maskPark || 1000;
  const P = {};
  // def(name, frames, loop, parts, {life}) - life: add breathing/blinking.
  const def = (name, frames, loop, parts, life = false) => {
    P[name] = { frames, loop, parts: life ? merge(ambient(frames), parts) : parts };
  };

  def('idle', 252, true, {}, true);

  // ---- travel (side view) ----
  def('walk', 50, true, merge(
    { sRig: { y: swing(2, 0, -4) }, sTorso: { rot: 5 }, sTail: { rot: swing(1, -8, 12) } },
    stride('sLeg', (ph) => ({ rot: swing(1, 24, -24, ph) })),
    stride('sShin', (ph) => ({ rot: swing(1, 30, 3, ph) })),
    stride('sArm', (ph) => ({ rot: swing(1, -22, 22, ph) }))
  ));
  def('run', 20, true, merge(
    { sRig: { y: swing(2, 0, -4) }, sTorso: { rot: 19 }, sHead: { rot: -9 }, sTail: { rot: -38 } },
    stride('sLeg', (ph) => ({ rot: swing(1, 52, -52, ph, 'linear') })),
    stride('sShin', (ph) => ({ rot: swing(1, 75, 3, ph, 'linear') })),
    stride('sArm', (ph) => ({ rot: swing(1, -70, 46, ph, 'linear') })),
    stride('sFore', () => ({ rot: -80 }))
  ));
  def('crouch', 20, true, merge(
    { sRig: { sx: 1.12, sy: 0.76, rot: swing(2, -2.5, 2.5, 0, 'linear') }, sTorso: { rot: 24 }, sHead: { rot: -14 }, sTail: { rot: swing(2, -8, 12) } },
    stride('sArm', () => ({ rot: 40 })),
    stride('sLeg', () => ({ rot: -14 })),
    stride('sShin', () => ({ rot: 30 }))
  ));
  def('pounce', 60, true, {
    sRig: { sx: 1.1, sy: 0.93 }, sTorso: { rot: 30 }, sHead: { rot: -16 }, sTail: { rot: -32 },
    sArmN: { rot: -128 }, sArmF: { rot: -108 }, sLegN: { rot: 48 }, sLegF: { rot: 68 }, sShinN: { rot: 16 }, sShinF: { rot: 16 },
  });
  def('climb', 30, true, merge(
    // sEdge: bring the far arm's clip mask (if any) into place.
    { sRig: { x: 9 }, sTorso: { rot: -4 }, sHead: { rot: -18 }, sTail: { rot: swing(1, -8, 12) }, sEdge: { x: -MASK_PARK } },
    { sArmF: { rot: swing(1, -158, -104) }, sArmN: { rot: swing(1, -158, -104, 0.5) } },
    { sLegF: { rot: swing(1, -48, 6) }, sLegN: { rot: swing(1, -48, 6, 0.5) } },
    { sShinF: { rot: swing(1, 72, 8) }, sShinN: { rot: swing(1, 72, 8, 0.5) } },
    stride('sFore', () => ({ rot: -18 }))
  ));

  // ---- acting (front view) ----
  def('land', 30, false, merge(
    { rig: { sx: keys([[0, 1.28, 'out'], [0.45, 0.93], [0.75, 1.04], [1, 1]]), sy: keys([[0, 0.62, 'out'], [0.45, 1.1], [0.75, 0.97], [1, 1]]) } },
    pair('arm', (s) => ({ rot: s * 40 }))
  ));
  def('confused', 168, true, {
    head: { rot: 12 }, armR: { rot: -150 }, foreR: { rot: swing(8, -55, -85) },
    ...(isMouse ? { armR: { rot: swing(8, -140, -160) } } : {}),
    browL: { y: -3 }, browR: { rot: -12 },
  }, true);
  def('embarrassed', 216, true, merge(
    { head: { y: 3, rot: -6 }, blush: { opacity: 0.85 }, legR: { rot: swing(4, -4, -16) } },
    pair('arm', (s) => ({ rot: s * -10 })),
    pair('brow', (s) => ({ rot: s * -14 }))
  ), true);
  def('look', 264, true, merge({ head: { rot: swing(2, -4, 5) } }, pair('brow', () => ({ y: -2 }))), true);
  def('startled', 33, false, merge(
    {
      rig: {
        y: keys([[0, 0, 'out'], [0.3, -26, 'in'], [0.62, 0], [1, 0]]),
        sx: keys([[0, 1.12], [0.3, 0.88], [0.62, 1.1], [1, 1]]),
        sy: keys([[0, 0.82], [0.3, 1.22], [0.62, 0.88], [1, 1]]),
      },
      eyes: { sx: 1.22, sy: 1.22 }, tail: { rot: -32 },
    },
    pair('arm', (s) => ({ rot: s * 110 })),
    pair('brow', () => ({ y: -4 }))
  ));
  def('tired', 168, true, merge(
    {
      torso: { rot: 5, sy: swing(6, 0.93, 0.98) }, head: { y: 4, rot: 4 }, eyes: { sy: 0.55 }, tail: { rot: 20 },
      sweat: {
        y: repeat(3, keys([[0, -3, 'in'], [0.96, 12, 'hold']])),
        opacity: repeat(3, keys([[0, 0, 'linear'], [0.3, 1, 'linear'], [0.96, 0, 'hold']])),
      },
    },
    pair('arm', (s) => ({ rot: s * -4 })),
    pair('brow', (s) => ({ rot: s * -14 }))
  ));
  def('sleep', 228, true, { rig: { sx: 1.06, sy: 0.88 }, torso: { sy: swing(1, 1, 1.035) }, head: { y: 4, rot: 9 }, eyes: { sy: 0.08 } });
  def('wave', 240, true, {
    rig: { y: swing(5, 0, -3) },
    ...(isMouse ? { armR: { rot: swing(10, -125, -165) } } : { armR: { rot: -150 }, foreR: { rot: swing(10, 35, -20) } }),
  }, true);
  def('cheer', 25, true, merge(
    { rig: { y: swing(1, 0, -9), sx: swing(1, 1.06, 0.96), sy: swing(1, 0.92, 1.06) } },
    pair('arm', (s) => ({ rot: s * 160 }))
  ));
  def('press', 18, true, merge(
    { rig: { y: swing(1, 0, -7), sx: swing(1, 1.12, 0.95), sy: swing(1, 0.84, 1.1) } },
    pair('arm', (s) => ({ rot: s * 120 }))
  ));
  def('taunt', 60, true, merge(
    { rig: { rot: swing(2, -6, 6) } },
    pair('arm', (s) => ({ rot: swing(5, s * 138, s * 164) })),
    pair('fore', (s) => ({ rot: s * 40 }))
  ));
  def('laugh', 20, true, merge(
    { rig: { y: swing(2, 1.5, -1.5, 0, 'linear'), rot: swing(2, -3, 3, 0, 'linear') }, eyes: { sy: 0.15 } },
    pair('arm', (s) => ({ rot: s * -24 }))
  ));
  def('fall', 40, true, {
    rig: { sx: 0.9, sy: 1.14 }, eyes: { sx: 1.25, sy: 1.25 }, tail: { rot: -40 },
    armL: { rot: swing(5, 165, 120, 0, 'linear') }, armR: { rot: swing(5, -165, -120, 0.5, 'linear') },
    legL: { rot: swing(4, 28, -8, 0, 'linear') }, legR: { rot: swing(4, -28, 8, 0.5, 'linear') },
    browL: { y: -4 }, browR: { y: -4 },
  });
  def('hang', 66, true, merge(
    { eyes: { sx: 1.15, sy: 1.15 }, tail: { rot: 24 }, legL: { rot: swing(1, -5, 5) }, legR: { rot: swing(1, -5, 5, 0.5) } },
    pair('arm', (s) => ({ rot: s * 18 })),
    pair('brow', () => ({ y: -3 }))
  ));
  def('scared', 16, true, merge(
    { rig: { x: swing(4, -1.6, 1.6, 0, 'linear') }, torso: { sy: 0.94 }, eyes: { sx: 1.2, sy: 1.2 }, tail: { rot: -36 } },
    pair('arm', (s) => ({ rot: s * 150 })),
    pair('fore', (s) => ({ rot: s * 75 })),
    pair('leg', (s) => ({ rot: swing(2, s * -9, s * 3, 0, 'linear') })),
    pair('brow', (s) => ({ y: -3, rot: s * -16 }))
  ));
  def('grab', 42, true, merge(
    { eyes: { sy: 0.18 }, tail: { rot: swing(1, -8, 12) }, legL: { rot: swing(1, -5, 5) }, legR: { rot: swing(1, -5, 5, 0.5) } },
    pair('arm', (s) => ({ rot: s * (isMouse ? 165 : 140) })),
    pair('fore', (s) => ({ rot: s * 55 }))
  ));
  def('splat', 30, false, merge(
    { rig: { sx: keys([[0, 1.14, 'out'], [0.45, 0.95], [1, 1]]), sy: keys([[0, 0.84, 'out'], [0.45, 1.05], [1, 1]]) }, eyes: { sx: 1.1, sy: 1.1 } },
    pair('arm', (s) => ({ rot: s * 128 })),
    pair('fore', (s) => ({ rot: s * 30 })),
    pair('brow', () => ({ y: -2 }))
  ));

  // ---- exercises ----
  def('ex-overhead', 240, true, merge(
    { rig: { sx: keys([[0, 1], [0.35, 0.97], [0.72, 0.97], [1, 1]]), sy: keys([[0, 1], [0.35, 1.06], [0.72, 1.06], [1, 1]]) } },
    pair('arm', (s) => ({ rot: keys([[0, s * 8], [0.35, s * 172], [0.72, s * 172], [1, s * 8]]) }))
  ), true);
  def('ex-side', 300, true, merge(
    { torso: { rot: keys([[0, 0], [0.25, 15], [0.5, 0], [0.75, -15], [1, 0]]) } },
    pair('arm', (s) => ({ rot: s * 170 }))
  ));
  def('ex-shoulders', 120, true, merge(
    { head: { y: swing(1, 0, -3) } },
    pair('arm', (s) => ({
      x: keys([[0, 0, 'linear'], [0.25, s * 2, 'linear'], [0.5, s * -3, 'linear'], [0.75, s * -2, 'linear'], [1, 0]]),
      y: keys([[0, 0, 'linear'], [0.25, -6, 'linear'], [0.5, -4, 'linear'], [0.75, 1, 'linear'], [1, 0]]),
    }))
  ));
  def('ex-march', 46, true, {
    rig: { y: swing(2, 0, -3) },
    legL: { y: swing(1, 0, -13) }, legR: { y: swing(1, 0, -13, 0.5) },
    armL: { rot: swing(1, 30, -14) }, armR: { rot: swing(1, 14, -30) },
  });
  def('ex-lookaway', 420, true, {
    head: {
      x: keys([[0, -4, 'hold'], [0.42, -4], [0.5, 4, 'hold'], [0.92, 4], [1, -4]]),
      rot: keys([[0, -7, 'hold'], [0.42, -7], [0.5, 7, 'hold'], [0.92, 7], [1, -7]]),
    },
    armL: { rot: 150 }, foreL: { rot: 75 },
  }, true);
  def('ex-wrists', 26, true, merge(
    isMouse ? pair('arm', (s) => ({ rot: swing(2, s * 60, s * 78, 0, 'linear') })) : pair('arm', (s) => ({ rot: s * 65 })),
    pair('fore', (s) => ({ rot: swing(2, s * 15, s * 50, 0, 'linear') }))
  ));

  // Tech-neck exercises.
  def('ex-chin', 216, true, merge(
    { head: { y: keys([[0, 0], [0.18, 0], [0.3, 3], [0.72, 3], [0.88, 0], [1, 0]]), sy: keys([[0, 1], [0.18, 1], [0.3, 0.96], [0.72, 0.96], [0.88, 1], [1, 1]]) } },
    { armR: { rot: -150 }, foreR: { rot: -80 } }
  ), true);
  def('ex-tilt', 420, true, {
    head: { rot: keys([[0, 0], [0.08, 0], [0.18, 18], [0.4, 18], [0.5, 0], [0.58, 0], [0.68, -18], [0.9, -18], [1, 0]]) },
  }, true);
  def('ex-chest', 240, true, merge(
    {
      torso: { sx: keys([[0, 1], [0.3, 1.05], [0.7, 1.05], [1, 1]]), sy: keys([[0, 1], [0.3, 1.02], [0.7, 1.02], [1, 1]]) },
      head: { y: keys([[0, 0], [0.3, -2], [0.7, -2], [1, 0]]) },
    },
    pair('arm', (s) => ({ rot: keys([[0, s * 6], [0.3, s * 30], [0.7, s * 30], [1, s * 6]]) }))
  ));

  P.sneak = P.idle;
  P.search = P.look;
  return wideHead(P, options.headLimit || 110);
}

// A head much wider than the shoulders hides an arm raised straight up. Past
// `LIMIT` degrees the upper arm stops and the elbow bends the rest of the way
// instead (a "hooray" arm), which keeps the paw up beside the head.
function wideHead(P, LIMIT) {
  const upper = (v) => (Math.abs(v) <= LIMIT ? v : Math.sign(v) * LIMIT);
  const excess = (v) => v - upper(v);
  const map = (value, fn) => (typeof value === 'number' ? fn(value) : value.map((k) => ({ ...k, v: fn(k.v) })));
  const out = {};
  const done = new Map(); // aliased entries (sneak = idle) stay one entry
  for (const [name, entry] of Object.entries(P)) {
    if (!done.has(entry)) {
      const parts = { ...entry.parts };
      for (const side of ['L', 'R']) {
        const arm = parts[`arm${side}`];
        if (!arm || arm.rot == null) continue;
        const fore = parts[`fore${side}`] || {};
        const base = fore.rot == null ? 0 : fore.rot;
        if (typeof base !== 'number' && typeof arm.rot !== 'number') continue; // both keyed: leave it
        parts[`arm${side}`] = { ...arm, rot: map(arm.rot, upper) };
        parts[`fore${side}`] = {
          ...fore,
          rot: typeof arm.rot === 'number' ? map(base, (f) => f + excess(arm.rot)) : map(arm.rot, (v) => base + excess(v)),
        };
      }
      done.set(entry, { ...entry, parts });
    }
    out[name] = done.get(entry);
  }
  return out;
}

module.exports = { poses };
