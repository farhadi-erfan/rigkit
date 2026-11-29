// The top-down preset: states, poses and inputs for characters built with
// rigkit.topdown (Python): three views (down, up, side) and a `facing` input
// that picks one, so every state plays in every direction.
//
//   const topdown = require('rigkit/presets/topdown');
//   module.exports = { ...topdown, characters: [...] };
//
// States: idle, walk, run, action, hurt, cheer, ride (seated, hands on the reins).
// Inputs:
//   facing   0 down (towards the camera), 1 up, 2 right, 3 left
// Character options: stride (how far the feet step, rig units; default 3),
// swing (how far the arms swing, degrees; default 22).
//
// The character's place is the centre of its box (anchor 'center'); draw it
// so the shadow's centre lands a little below the box's centre.
'use strict';
const { swing, keys, merge } = require('../../lib/motion');

// The three views' names for one joint: armL -> {down: armL, up: uArmL, side: ...}.
const up = (n) => 'u' + n[0].toUpperCase() + n.slice(1);
const sd = (n) => 's' + n[0].toUpperCase() + n.slice(1);

// The same channels on the down and up views' parts (front and back look alike from above).
const both = (parts) => {
  const out = {};
  for (const [n, ch] of Object.entries(parts)) {
    out[n] = ch;
    out[up(n)] = ch;
  }
  return out;
};
// The same channels on all three views' parts.
const all = (parts) => {
  const out = both(parts);
  for (const [n, ch] of Object.entries(parts)) out[sd(n)] = ch;
  return out;
};

// A blink, every few seconds.
const blink = (frames) => ({ eyes: { sy: keys([[0, 1, 'hold'], [0.94, 1], [0.97, 0.1], [1, 1]]) }, sEyes: { sy: keys([[0, 1, 'hold'], [0.94, 1], [0.97, 0.1], [1, 1]]) } });

const states = {
  idle: {},
  walk: {},
  run: {},
  action: {}, // use, swing or throw something with the right arm
  hurt: {},
  cheer: {},
  ride: {}, // seated (on a mount, a cart, a bench), both hands forward on the reins
};

function poses(o = {}) {
  const st = o.stride != null ? o.stride : 3;
  const sw = o.swing != null ? o.swing : 22;
  const P = {};
  const def = (name, frames, loop, parts) => (P[name] = { frames, loop, parts });

  def('idle', 180, true, merge(
    all({ body: { sy: swing(1, 1, 1.03) }, head: { y: swing(1, 0, -0.6) } }),
    blink(180)
  ));

  // Down and up: the feet step up and down the screen and the arms swing out;
  // side: the feet stride forwards and back and the arms swing past the body.
  const gait = (frames, k) => merge(
    all({ body: { y: swing(2, 0, -1.5 * k) } }),
    both({ footL: { y: swing(1, -st * k, st * 0.6 * k) }, footR: { y: swing(1, -st * k, st * 0.6 * k, 0.5) } }),
    both({ armL: { rot: swing(1, sw * k, -sw * 0.4 * k) }, armR: { rot: swing(1, sw * 0.4 * k, -sw * k) } }),
    {
      sFootN: { x: swing(1, st * 1.4 * k, -st * 1.4 * k), y: swing(2, 0, -st * 0.5 * k) },
      sFootF: { x: swing(1, -st * 1.4 * k, st * 1.4 * k), y: swing(2, -st * 0.5 * k, 0) },
      sArmN: { rot: swing(1, -sw * 1.4 * k, sw * 1.4 * k) },
      sArmF: { rot: swing(1, sw * 1.4 * k, -sw * 1.4 * k) },
      sBody: { rot: 4 * k },
    }
  );
  def('walk', 40, true, gait(40, 1));
  def('run', 24, true, merge(gait(24, 1.6), { sHead: { rot: -4 }, sBody: { rot: 9 } }));

  // The right arm winds up and swings through.
  def('action', 30, false, merge(
    { armR: { rot: keys([[0, 0], [0.3, 40, 'in'], [0.55, -120, 'out'], [1, 0]]) } },
    { uArmR: { rot: keys([[0, 0], [0.3, 40, 'in'], [0.55, -120, 'out'], [1, 0]]) } },
    { sArmN: { rot: keys([[0, 0], [0.3, 50, 'in'], [0.55, -150, 'out'], [1, 0]]) }, sBody: { rot: keys([[0, 0], [0.3, -6], [0.55, 10], [1, 0]]) } },
    all({ body: { sy: keys([[0, 1], [0.3, 0.95], [0.55, 1.04], [1, 1]]) } })
  ));

  def('hurt', 30, false, merge(
    all({
      body: { x: keys([[0, 0, 'linear'], [0.1, -2.5, 'linear'], [0.2, 2.5, 'linear'], [0.3, -2, 'linear'], [0.4, 1.5, 'linear'], [0.5, 0]]),
        sx: keys([[0, 1.08, 'out'], [0.4, 0.97], [1, 1]]), sy: keys([[0, 0.9, 'out'], [0.4, 1.03], [1, 1]]) },
    }),
    { eyes: { sy: 0.3 }, sEyes: { sy: 0.3 } }
  ));

  def('cheer', 36, true, merge(
    all({ body: { y: swing(1, 0, -5), sy: swing(1, 0.94, 1.04) } }),
    both({ armL: { rot: swing(2, 120, 132) }, armR: { rot: swing(2, -120, -132) } }),
    { sArmN: { rot: -165 }, sArmF: { rot: -150 } }
  ));

  // Seated, reaching forward to hold reins, with a small bob from the mount.
  // Down: the arms come in and towards the camera (foreshortened); up: they
  // reach away, behind the back, so the hands are hidden; side: forwards.
  def('ride', 40, true, merge(
    all({ body: { y: swing(2, 0, -1) } }),
    both({ footL: { x: -st * 2, y: -st }, footR: { x: st * 2, y: -st } }),
    { armL: { rot: -20, sy: 0.85 }, armR: { rot: 20, sy: 0.85 } },
    { uArmL: { rot: -15, sy: 0.7 }, uArmR: { rot: 15, sy: 0.7 }, uHandL: { opacity: 0 }, uHandR: { opacity: 0 } },
    { sArmN: { rot: -60 }, sArmF: { rot: -55 }, sFootN: { x: st, y: -st }, sFootF: { x: st, y: -st } }
  ));
  return P;
}

const inputs = () => ({
  facing: { type: 'number', default: 0, views: [{ view: 'down' }, { view: 'up' }, { view: 'side' }, { view: 'side', mirror: true }] },
});

module.exports = { states, poses, switches: {}, inputs, anchor: 'center', margin: { x: 24, top: 24, bottom: 24 } };
