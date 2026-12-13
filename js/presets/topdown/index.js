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
// Character options:
//   step   ground travel per walk step, in rig units. Set it so the feet don't
//          skate: the game advances one walk cycle per 2 * step * scale pixels
//          walked and one run cycle per 2.5 * step * scale (scale: how big it
//          draws the art). \`rigkit gait\` checks it. Without it, a walk cycle
//          carries the character 4.4 * stride.
//   stride how far the feet step when there's no `step` (rig units; default 3)
//   swing  how far the arms swing in side view (degrees; default 22)
//   lift   how high a foot rises in a walk (rig units; default stride * 0.3)
//   bob    how far the body dips in a walk (rig units; default 1.5)
//
// The character's place is the centre of its box (anchor 'center'); draw it
// so the shadow's centre lands a little below the box's centre.
'use strict';
const { swing, keys, merge } = require('../../lib/motion');
const { cycle, foot, bob, armSwing, wrap, TAU } = require('../../lib/gait');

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

  // Walk and run (gait.js): the planted foot moves against travel at the
  // ground's speed, in a straight line, and lifts only while it swings.
  //   down: forward is down the screen (+y), towards the camera: the forward
  //         foot is a little bigger, the back one smaller;
  //   up:   forward is up the screen (-y), away from the camera;
  //   side: forward is +x (left is the mirrored side view).
  // Arms swing opposite the legs, a beat behind. In side view they swing past
  // the body; front and back, an arm swinging towards or away from the camera
  // only shortens a little and turns in slightly. The body bobs twice a cycle
  // and sways over the planted foot; the head trails it.
  // Ground travel per cycle (rig units), the same in every view so the game can
  // match all of them: a walk is two steps; a run's steps are a quarter longer.
  // A planted foot moves at the ground's speed for its share of the cycle, so
  // it sweeps ground * stance / 2 either side of the body.
  const groundOf = (run) => (o.step != null ? 2 * o.step : 4.4 * st) * (run ? 1.25 : 1);
  const gait = (frames, run) => {
    const k = run ? 1.6 : 1;
    const stance = run ? 0.35 : 0.6;
    const lift = (o.lift != null ? o.lift : Math.max(1, st * 0.3)) * (run ? 1.8 : 1);
    const bobBy = (o.bob != null ? o.bob : 1.5) * (run ? 1.6 : 1);
    const n = Math.min(frames, 48);
    const c = (fn) => cycle(n, fn);
    const sweep = (groundOf(run) * stance) / 2;
    const F = (u) => foot(u, { sweep, stance, lift });
    const half = (u) => wrap(u + 0.5);
    const out = {};
    const put = (part, ch) => (out[part] = { ...(out[part] || {}), ...ch });
    // Feet: A lands at u = 0 (footL, sFootN), B at u = 0.5 (footR, sFootF).
    for (const [name, at] of [['footL', (u) => u], ['footR', half]]) {
      const depth = (u) => F(at(u)).along / sweep; // -1 back .. +1 forward
      put(name, { y: c((u) => F(at(u)).along - F(at(u)).lift), sx: c((u) => 1 + 0.06 * depth(u)), sy: c((u) => 1 + 0.06 * depth(u)) });
      put(up(name), { y: c((u) => -F(at(u)).along - F(at(u)).lift), sx: c((u) => 1 - 0.05 * depth(u)), sy: c((u) => 1 - 0.05 * depth(u)) });
    }
    for (const [name, at] of [['sFootN', (u) => u], ['sFootF', half]]) {
      put(name, {
        x: c((u) => F(at(u)).along),
        y: c((u) => -F(at(u)).lift),
        // Flat while it's down (turning it there slides the sole); in the air
        // the toe dips and comes back up, flat again before it lands.
        rot: c((u) => { const f = F(at(u)); return f.phase === 'air' ? 60 * k * f.s * (1 - f.s) ** 2 : 0; }),
      });
    }
    // Arms. Front and back: forward = towards (down view) or away (up view).
    const front = sw * 0.25 * k;
    for (const [name, sign, opp] of [['armL', -1, true], ['armR', 1, false]]) {
      const fwd = (u) => armSwing(u, { opposite: opp });
      const ch = { rot: c((u) => sign * front * fwd(u)), sy: c((u) => 1 - 0.1 * fwd(u) ** 2) };
      put(name, ch); put(up(name), ch);
    }
    // Side: negative rotation swings the hand forward (+x).
    const sideArm = sw * (run ? 1.4 : 1);
    put('sArmN', { rot: c((u) => -sideArm * armSwing(u)) });
    put('sArmF', { rot: c((u) => -sideArm * armSwing(u, { opposite: false })) });
    // Body: the bob, a sway over the planted foot (front and back), a lean (side).
    const sway = run ? 0.4 : 0.8;
    const y = c((u) => bob(u, { amount: bobBy, run, stance }));
    put('body', { y, x: c((u) => -sway * Math.cos(TAU * (u - stance / 2))) });
    put('uBody', { y, x: c((u) => -sway * Math.cos(TAU * (u - stance / 2))) });
    put('sBody', { y, rot: run ? 9 : 3 });
    // The head trails the body's bob a little.
    const trail = c((u) => -0.35 * bob(wrap(u - 0.08), { amount: bobBy, run, stance }) + 0.35 * bob(u, { amount: bobBy, run, stance }));
    put('head', { y: trail }); put('uHead', { y: trail });
    put('sHead', { y: trail, rot: run ? -4 : c((u) => 1.2 * Math.cos(2 * TAU * (u - 0.14))) });
    return out;
  };
  def('walk', 40, true, gait(40, false));
  def('run', 24, true, gait(24, true));
  // How far the character travels per cycle (rig units), for \`rigkit gait\`:
  // two steps, each as long as a planted foot's sweep.
  if (o.step != null) { P.walk.ground = groundOf(false); P.run.ground = groundOf(true); }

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
