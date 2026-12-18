// The Beans' acting: one pose table for every bean (same part names).
// Angles in degrees (positive = clockwise), offsets in rig units
// (1 unit = 5 stage px), 60 frames a second.
//
// options per character (rigkit.config.js):
//   lid   rig units a lid travels to close the eye fully
//   look  how far pupils travel for lookX / lookY
'use strict';
const { swing, keys, merge } = require('../../../js/lib/motion');

const MOUTH = { flat: 'mFlat', tiny: 'mTiny', smile: 'mSmile', grin: 'mGrin', grit: 'mGrit', scream: 'mScream', o: 'mO', forced: 'mForced', shy: 'mShy' };

const states = {
  idle: { mouth: 'flat' },
  nodHope: { mouth: 'smile' },
  nodBig: { mouth: 'grin' },
  nodSpring: { mouth: 'grin' },
  peak: { mouth: 'grin' },
  settle: { mouth: 'grin' },
  poker: { mouth: 'tiny' },
  pokerBlink: { mouth: 'tiny' },
  twitch: { mouth: 'tiny' },
  fume: { mouth: 'grit' },
  charge: { mouth: 'scream' },
  punch: { mouth: 'scream' },
  flinch: { mouth: 'o' },
  stepAway: { mouth: 'shy' },
  push: { mouth: 'grit' },
  hustle: { mouth: 'grin' },
  ready: { mouth: 'smile' },
  readyRope: { mouth: 'smile' },
  glance: { mouth: 'tiny' },
  sigh: { mouth: 'flat' },
  presentForced: { mouth: 'forced' },
  sitScroll: { mouth: 'flat' },
  lookUp: { mouth: 'flat' },
  sitShy: { mouth: 'shy' },
  sitNod: { mouth: 'shy' },
  realize: { mouth: 'o' },
  throwPhone: { mouth: 'grin' },
  standUp: { mouth: 'grin' },
  peekNod: { mouth: 'flat' },
  peekScroll: { mouth: 'flat' },
  cheer: { mouth: 'grin' },
  shush: { mouth: 'o' },
  putDown: { mouth: 'flat' },
  sleeves: { mouth: 'grit' },
  knuckles: { mouth: 'grit' },
  stomp: { mouth: 'grit' },
  walk: { mouth: 'flat' },
  pull: { mouth: 'flat' },
  boomHold: { mouth: 'smile' },
  boomNod: { mouth: 'grin' },
  boomPoker: { mouth: 'tiny' },
  peek: { mouth: 'flat' },
};

const switches = {
  mouth: {
    default: 'flat',
    options: Object.fromEntries(Object.entries(MOUTH).map(([k, v]) => [k, [v]])),
  },
};

// Faces: brows, lids, pupils and the effects on the head.
function face(name, o) {
  const L = o.lid;
  const f = {
    neutral: {},
    hopeful: { browL: { y: -3, rot: -10 }, browR: { y: -3, rot: 10 }, pupilL: { sx: 1.1, sy: 1.1 }, pupilR: { sx: 1.1, sy: 1.1 } },
    excited: { browL: { y: -7, rot: -4 }, browR: { y: -7, rot: 4 }, pupilL: { sx: 1.3, sy: 1.3 }, pupilR: { sx: 1.3, sy: 1.3 } },
    poker: { lidL: { y: L * 0.42 }, lidR: { y: L * 0.42 }, browL: { y: 1.5 }, browR: { y: 1.5 }, pupilL: { sx: 0.78, sy: 0.78 }, pupilR: { sx: 0.78, sy: 0.78 } },
    angry: { lidL: { y: L * 0.34, rot: 22 }, lidR: { y: L * 0.34, rot: -22 }, browL: { y: 3, rot: 24 }, browR: { y: 3, rot: -24 },
             pupilL: { sx: 0.6, sy: 0.6 }, pupilR: { sx: 0.6, sy: 0.6 }, vein: { opacity: 1 } },
    scared: { browL: { y: -6, rot: -14 }, browR: { y: -6, rot: 14 }, pupilL: { sx: 0.55, sy: 0.55 }, pupilR: { sx: 0.55, sy: 0.55 }, sweat: { opacity: 1 } },
    tired: { lidL: { y: L * 0.5 }, lidR: { y: L * 0.5 }, browL: { y: 2, rot: -6 }, browR: { y: 2, rot: 6 } },
  }[name];
  return f;
}

// A nod: the head dips and comes back. amp = degrees, dip = rig units,
// stretch = head squash on the down beat, n = nods per state cycle.
function nod({ n = 1, amp = 8, dip = 1.5, stretch = 0, body = 0.02, arms = 0, ease = 'inout' }) {
  const head = { rot: swing(n, 0, amp, 0, ease), y: swing(n, 0, dip, 0, ease) };
  if (stretch) { head.sy = swing(n, 1 + stretch, 1 - stretch * 0.7, 0, ease); head.sx = swing(n, 1 - stretch * 0.5, 1 + stretch * 0.5, 0, ease); }
  const p = { head, body: { sy: swing(n, 1, 1 - body, 0, ease), sx: swing(n, 1, 1 + body * 0.6, 0, ease) },
              hair: { rot: swing(n, -amp * 0.8, amp * 1.4, 1, ease) } };
  if (arms) { p.armL = { rot: swing(n, 6, 6 + arms, 1, ease) }; p.armR = { rot: swing(n, -6, -6 - arms, 1, ease) }; }
  return p;
}

const blink = (L, at = 0.9) => ({
  lidL: { y: keys([[0, L * 0, 'hold'], [at, 0, 'in'], [at + 0.03, L], [at + 0.07, 0], [1, 0]]) },
  lidR: { y: keys([[0, L * 0, 'hold'], [at, 0, 'in'], [at + 0.03, L], [at + 0.07, 0], [1, 0]]) },
});

function poses(o = {}) {
  const L = o.lid || 20;
  const P = {};
  const def = (name, frames, loop, parts) => { P[name] = { frames, loop, parts }; };

  def('idle', 180, true, merge({ torso: { sy: swing(1, 1, 1.02) } }, blink(L, 0.8)));

  // Small hopeful nods (looking at the narrator).
  def('nodHope', 40, true, merge(face('hopeful', o), nod({ amp: 7, dip: 1.2, body: 0.015 })));

  // Big excited nods with the whole body.
  def('nodBig', 26, true, merge(face('excited', o), nod({ amp: 13, dip: 3, stretch: 0.05, body: 0.05, arms: 10 })));

  // The spring: the head bounces on its neck, feet leave the ground, eyes wobble.
  def('nodSpring', 14, true, merge(face('excited', o), {
    head: { y: keys([[0, -9, 'in'], [0.5, 7, 'out'], [1, -9]]), sy: keys([[0, 1.2, 'in'], [0.5, 0.82, 'out'], [1, 1.2]]),
            sx: keys([[0, 0.88, 'in'], [0.5, 1.14, 'out'], [1, 0.88]]), rot: swing(1, -4, 9) },
    neck: { sy: keys([[0, 2.2, 'in'], [0.5, 0.7, 'out'], [1, 2.2]]) },
    rig: { y: keys([[0, -10, 'in'], [0.5, 0, 'out'], [1, -10]]) },
    body: { sy: keys([[0, 1.1, 'in'], [0.5, 0.86, 'out'], [1, 1.1]]), sx: keys([[0, 0.94, 'in'], [0.5, 1.1, 'out'], [1, 0.94]]) },
    eyeL: { sx: swing(1, 0.85, 1.2), sy: swing(1, 1.2, 0.85) },
    eyeR: { sx: swing(1, 1.15, 0.9, 1), sy: swing(1, 0.9, 1.25, 1) },
    hair: { rot: swing(1, -30, 30, 1) },
    armL: { rot: swing(1, 40, 90, 1) }, armR: { rot: swing(1, -40, -90, 1) },
    foreL: { rot: swing(1, 20, -30) }, foreR: { rot: swing(1, -20, 30) },
    legL: { rot: swing(1, 0, 12) }, legR: { rot: swing(1, 0, -12) },
  }));

  // The top of the anticipation: stretched up, arms high, held (one shot).
  def('peak', 18, false, merge(face('excited', o), {
    head: { y: keys([[0, 0], [0.4, -8, 'out'], [1, -7]]), sy: keys([[0, 1], [0.4, 1.16, 'out'], [1, 1.12]]), sx: keys([[0, 1], [0.4, 0.9], [1, 0.92]]) },
    neck: { sy: keys([[0, 1], [0.4, 1.8], [1, 1.7]]) },
    body: { sy: keys([[0, 0.9, 'out'], [0.4, 1.08], [1, 1.06]]) },
    armL: { rot: keys([[0, 20], [0.4, 150, 'out'], [1, 145]]) }, armR: { rot: keys([[0, -20], [0.4, -150, 'out'], [1, -145]]) },
    rig: { y: keys([[0, 0], [0.4, -4, 'out'], [1, -3]]) },
    hair: { rot: keys([[0, -20], [0.5, 25], [1, 20]]) },
  }));

  // The punchline lands: one leftover bounce, decaying (one shot).
  def('settle', 46, false, {
    head: { rot: keys([[0, 12, 'out'], [0.25, -7], [0.5, 4], [0.72, -1.5], [1, 0]]), y: keys([[0, 5, 'out'], [0.3, -2], [0.6, 0.6], [1, 0]]),
            sy: keys([[0, 0.86, 'out'], [0.25, 1.07], [0.5, 0.98], [1, 1]]) },
    hair: { rot: keys([[0, 30, 'out'], [0.2, -24], [0.45, 14], [0.7, -6], [1, 0]]) },
    armL: { rot: keys([[0, 60, 'out'], [0.4, 6], [1, 4]]) }, armR: { rot: keys([[0, -60, 'out'], [0.4, -6], [1, -4]]) },
    browL: { y: -4 }, browR: { y: -4 },
  });

  // Flat stare into the lens. A moving hold: almost nothing.
  def('poker', 240, true, merge(face('poker', o), { torso: { sy: swing(1, 1, 1.008) }, armL: { rot: 3 }, armR: { rot: -3 } }));
  // Same, with one slow blink (one shot, holds after).
  def('pokerBlink', 70, false, merge(face('poker', o), {
    lidL: { y: keys([[0, L * 0.42, 'in'], [0.35, L], [0.55, L, 'out'], [1, L * 0.42]]) },
    lidR: { y: keys([[0, L * 0.42, 'in'], [0.35, L], [0.55, L, 'out'], [1, L * 0.42]]) },
    armL: { rot: 3 }, armR: { rot: -3 },
  }));
  // Poker face, the right eye starts twitching (irregular).
  const tw = (t) => [[t, 0, 'hold'], [t + 0.01, 1, 'hold'], [t + 0.035, 0, 'hold']];
  def('twitch', 90, true, merge(face('poker', o), {
    lidR: { y: keys([[0, L * 0.42, 'hold'], [0.2, L * 0.7, 'hold'], [0.23, L * 0.42, 'hold'], [0.55, L * 0.75, 'hold'], [0.57, L * 0.42, 'hold'],
                     [0.62, L * 0.8, 'hold'], [0.65, L * 0.42, 'hold'], [1, L * 0.42]]) },
    browR: { y: keys([[0, 1.5, 'hold'], [0.2, -1, 'hold'], [0.23, 1.5, 'hold'], [0.55, -1.5, 'hold'], [0.57, 1.5, 'hold'], [0.62, -2, 'hold'], [0.65, 1.5, 'hold'], [1, 1.5]]) },
    twitch: { opacity: keys([[0, 0, 'hold'], ...tw(0.2), ...tw(0.55), ...tw(0.62), [1, 0]]) },
    head: { rot: keys([[0, 0, 'hold'], [0.55, 1.5, 'hold'], [0.65, 0, 'hold'], [1, 0]]) },
  }));

  // Fuming: crouched, shaking, steam (loop).
  def('fume', 12, true, merge(face('angry', o), {
    body: { x: swing(2, -0.8, 0.8, 0, 'linear'), sy: 0.94, sx: 1.04 },
    head: { x: swing(2, 0.8, -0.8, 0, 'linear'), y: 1 },
    armL: { rot: -30 }, foreL: { rot: 70 }, armR: { rot: 30 }, foreR: { rot: -70 },
    legL: { rot: 8 }, legR: { rot: -8 },
    steamL: { opacity: keys([[0, 1, 'hold'], [0.5, 0.0, 'hold'], [1, 1]]), sy: swing(1, 0.9, 1.15) },
    steamR: { opacity: keys([[0, 0, 'hold'], [0.5, 1, 'hold'], [1, 0]]), sy: swing(1, 1.1, 0.9) },
  }));

  // Charging the lens: screaming, running in place, arms windmilling (loop; the scene moves him).
  def('charge', 12, true, merge(face('angry', o), {
    rig: { y: swing(2, 0, -5) },
    body: { rot: swing(1, -4, 4), sy: swing(2, 1.04, 0.95) },
    head: { rot: swing(1, 5, -5), y: swing(2, 0, 2) },
    legL: { rot: swing(1, 30, -30) }, legR: { rot: swing(1, 30, -30, 1) },
    armL: { rot: keys([[0, 0, 'linear'], [1, 360]]) }, armR: { rot: keys([[0, 0, 'linear'], [1, -360]]) },
    steamL: { opacity: 1 }, steamR: { opacity: 1 },
  }));

  // The punch at the lens: wind up, strike (the fist grows toward camera), recoil (one shot).
  def('punch', 24, false, merge(face('angry', o), {
    body: { rot: keys([[0, 0], [0.35, -14, 'in'], [0.5, 10, 'out'], [1, 6]]), sy: keys([[0, 1], [0.35, 0.9, 'in'], [0.5, 1.08], [1, 1]]) },
    armR: { rot: keys([[0, -30], [0.35, 40, 'in'], [0.5, -175, 'out'], [0.75, -170], [1, -168]]) },
    foreR: { rot: keys([[0, 0], [0.35, -90, 'in'], [0.5, 0, 'out'], [1, 0]]), sx: keys([[0, 1], [0.35, 1, 'in'], [0.5, 2.4, 'out'], [0.7, 2.2], [1, 2.1]]),
             sy: keys([[0, 1], [0.35, 1, 'in'], [0.5, 2.4, 'out'], [0.7, 2.2], [1, 2.1]]) },
    armL: { rot: keys([[0, 20], [0.35, -40], [0.5, 60], [1, 50]]) },
    head: { rot: keys([[0, 0], [0.35, -10], [0.5, 8], [1, 4]]) },
  }));

  // Flinch away from the violence (one shot, hold).
  def('flinch', 16, false, merge(face('scared', o), {
    body: { rot: keys([[0, 0, 'out'], [0.5, -10], [1, -8]]), x: keys([[0, 0, 'out'], [0.5, -4], [1, -3]]) },
    head: { rot: keys([[0, 0, 'out'], [0.5, -12], [1, -9]]), y: 2 },
    armL: { rot: keys([[0, 0], [0.5, 70], [1, 64]]) }, foreL: { rot: keys([[0, 0], [0.5, 90], [1, 86]]) },
    armR: { rot: keys([[0, 0], [0.5, -40], [1, -36]]) }, foreR: { rot: keys([[0, 0], [0.5, -100], [1, -96]]) },
  }));

  // Tiptoeing away sideways (loop; the scene moves him). Nervous little steps.
  def('stepAway', 30, true, merge(face('scared', o), {
    rig: { y: swing(2, 0, -2.5) },
    legL: { rot: swing(1, -10, 14) }, legR: { rot: swing(1, -14, 10, 1) },
    armL: { rot: 20 }, foreL: { rot: 60 }, armR: { rot: -20 }, foreR: { rot: -60 },
    body: { rot: -4 }, head: { rot: -8 },
    pupilL: { x: -(o.look || 3) }, pupilR: { x: -(o.look || 3) },
  }));

  // Pushing something heavy to his right (loop; the scene moves it).
  def('push', 40, true, merge(face('angry', o), {
    vein: { opacity: 0 },
    body: { rot: 10, sy: swing(2, 0.96, 1) }, head: { rot: 6, y: swing(2, 0, 1) },
    armL: { rot: -78 }, foreL: { rot: -8 }, armR: { rot: -70 }, foreR: { rot: -18 },
    legL: { rot: swing(1, 18, -6) }, legR: { rot: swing(1, 6, -18, 1) },
    rig: { y: swing(2, 0, -1.5) },
  }));

  // Hurrying in with something (loop).
  def('hustle', 16, true, merge(face('excited', o), {
    rig: { y: swing(2, 0, -4) }, body: { rot: 8 },
    legL: { rot: swing(1, 28, -28) }, legR: { rot: swing(1, 28, -28, 1) },
    armL: { rot: -70 }, armR: { rot: -60 }, foreL: { rot: -20 }, foreR: { rot: -20 },
    hair: { rot: swing(1, -10, 10) },
  }));

  // Finger on the trigger, bouncing with excitement (loop). The trigger is to his right.
  def('ready', 20, true, merge(face('excited', o), {
    rig: { y: swing(1, 0, -2.5) }, body: { sy: swing(1, 1, 0.95) },
    armR: { rot: -60 }, foreR: { rot: -30 }, armL: { rot: swing(1, 20, 34) }, foreL: { rot: 30 },
    head: { rot: swing(1, -3, 3) },
  }));

  // Holding a rope above, ready to pull (loop).
  def('readyRope', 40, true, merge(face('hopeful', o), {
    armR: { rot: -165 }, foreR: { rot: -6 }, armL: { rot: 10 },
    body: { sy: swing(1, 1, 0.985) }, head: { rot: swing(1, -2, 4) },
  }));

  // Eyes slide toward the chaos, head follows a beat later (one shot).
  def('glance', 40, false, merge(face('poker', o), {
    pupilL: { x: keys([[0, 0, 'out'], [0.25, -(o.look || 3)], [1, -(o.look || 3)]]) },
    pupilR: { x: keys([[0, 0, 'out'], [0.25, -(o.look || 3)], [1, -(o.look || 3)]]) },
    head: { rot: keys([[0, 0, 'hold'], [0.3, 0, 'inout'], [0.7, -8], [1, -8]]) },
  }));

  // A silent sigh: shoulders up, then drop (one shot).
  def('sigh', 60, false, merge(face('tired', o), {
    body: { sy: keys([[0, 1], [0.35, 1.06, 'inout'], [0.7, 0.93, 'out'], [1, 0.95]]) },
    head: { y: keys([[0, 0], [0.35, -2], [0.7, 3], [1, 2.5]]), rot: keys([[0, 0], [0.7, 6], [1, 5]]) },
    armL: { rot: keys([[0, 0], [0.35, -6], [0.7, 4], [1, 4]]) }, armR: { rot: keys([[0, 0], [0.35, 6], [0.7, -4], [1, -4]]) },
  }));

  // Presenting the billboard with an exhausted forced smile (loop).
  def('presentForced', 120, true, merge(face('tired', o), {
    armR: { rot: -100 }, foreR: { rot: -20 }, armL: { rot: 6 },
    head: { rot: swing(1, 3, 4) },
    browL: { y: -1, rot: -8 }, browR: { y: -1, rot: 8 },
  }));

  // ---- sitting on the floor (the opening) ----
  const D = o.leg || 20;  // how far the body drops to sit: the leg length
  const sit = (extra = {}) => merge({
    body: { y: D }, legL: { rot: 78, y: D * 0.15 }, legR: { rot: -78, y: D * 0.15 },
    shadow: { sx: 1.1 },
  }, extra);
  const holdPhone = { armR: { rot: 38 }, foreR: { rot: 70 }, armL: { rot: -24 }, foreL: { rot: -60 }, phone: { opacity: 1 } };
  // Slumped, scrolling with one thumb, eyes on the phone.
  def('sitScroll', 48, true, sit(merge(holdPhone, {
    body: { y: D, rot: -3, sy: 0.96 }, head: { rot: 8, y: 3 },
    lidL: { y: L * 0.55 }, lidR: { y: L * 0.55 }, browL: { y: 2 }, browR: { y: 2 },
    pupilL: { x: -(o.look || 3) * 0.3, y: (o.look || 3) * 0.9 }, pupilR: { x: -(o.look || 3) * 0.3, y: (o.look || 3) * 0.9 },
    foreR: { rot: keys([[0, 70, 'hold'], [0.1, 70, 'out'], [0.18, 76], [0.3, 70, 'hold'], [0.55, 70, 'out'], [0.63, 76], [0.75, 70]]) },
    phone: { opacity: 1, y: keys([[0, 0, 'hold'], [0.1, 0], [0.18, -1], [0.3, 0, 'hold'], [0.55, 0], [0.63, -1], [0.75, 0]]) },
  })));
  // Eyes go up first, then the head; down to the phone, up again (one shot, holds looking at the lens).
  def('lookUp', 150, false, sit(merge(holdPhone, {
    body: { y: D, rot: keys([[0, -3], [0.3, -3, 'inout'], [0.45, 0], [1, 0]]), sy: 0.97 },
    head: { rot: keys([[0, 8, 'hold'], [0.2, 8, 'inout'], [0.35, 0], [0.48, 0, 'inout'], [0.56, 6], [0.66, 6, 'inout'], [0.76, 0], [1, 0]]),
            y: keys([[0, 3, 'hold'], [0.2, 3, 'inout'], [0.35, 0], [1, 0]]) },
    pupilL: { y: keys([[0, (o.look || 3) * 0.9, 'hold'], [0.1, (o.look || 3) * 0.9, 'out'], [0.16, -(o.look || 3) * 0.2], [0.48, -(o.look || 3) * 0.2, 'out'], [0.53, (o.look || 3) * 0.9], [0.64, (o.look || 3) * 0.9, 'out'], [0.69, 0], [1, 0]]) },
    pupilR: { y: keys([[0, (o.look || 3) * 0.9, 'hold'], [0.1, (o.look || 3) * 0.9, 'out'], [0.16, -(o.look || 3) * 0.2], [0.48, -(o.look || 3) * 0.2, 'out'], [0.53, (o.look || 3) * 0.9], [0.64, (o.look || 3) * 0.9, 'out'], [0.69, 0], [1, 0]]) },
    lidL: { y: keys([[0, L * 0.55], [0.16, L * 0.4], [1, L * 0.35]]) }, lidR: { y: keys([[0, L * 0.55], [0.16, L * 0.4], [1, L * 0.35]]) },
  })));
  // Caught: a tiny embarrassed smile, blush, two reluctant little nods.
  def('sitShy', 80, true, sit(merge(holdPhone, {
    blush: { opacity: 1 }, lidL: { y: L * 0.3 }, lidR: { y: L * 0.3 }, browL: { y: -2, rot: -10 }, browR: { y: -2, rot: 10 },
    head: { rot: keys([[0, 0, 'hold'], [0.3, 0, 'inout'], [0.4, 6], [0.5, 0, 'inout'], [0.6, 6], [0.7, 0], [1, 0]]), y: keys([[0, 0, 'hold'], [0.3, 0], [0.4, 1.5], [0.5, 0], [0.6, 1.5], [0.7, 0], [1, 0]]) },
  })));
  // Nodding more decisively now, still sitting.
  def('sitNod', 34, true, sit(merge(holdPhone, merge(face('hopeful', o), nod({ amp: 10, dip: 2.5, body: 0.03 })), { body: { y: D, sy: swing(1, 1, 0.97) } })));
  // Eyes widen, brows lift, posture straightens: there might be a way out (one shot).
  def('realize', 30, false, sit(merge(holdPhone, {
    body: { y: D, sy: keys([[0, 0.96], [0.4, 1.08, 'out'], [1, 1.05]]) }, head: { y: keys([[0, 2], [0.4, -3, 'out'], [1, -2]]) },
    eyeL: { sx: keys([[0, 1], [0.35, 1.18, 'out'], [1, 1.12]]), sy: keys([[0, 1], [0.35, 1.2, 'out'], [1, 1.14]]) },
    eyeR: { sx: keys([[0, 1], [0.35, 1.18, 'out'], [1, 1.12]]), sy: keys([[0, 1], [0.35, 1.2, 'out'], [1, 1.14]]) },
    browL: { y: keys([[0, 0], [0.35, -8, 'out'], [1, -7]]) }, browR: { y: keys([[0, 0], [0.35, -8, 'out'], [1, -7]]) },
    pupilL: { sx: 1.25, sy: 1.25 }, pupilR: { sx: 1.25, sy: 1.25 },
  })));
  // Flings the phone over his shoulder without looking (one shot; the phone leaves the hand at ~0.5).
  def('throwPhone', 36, false, sit(merge(face('excited', o), {
    armR: { rot: keys([[0, 38], [0.3, 70, 'in'], [0.5, -150, 'out'], [1, -120]]) }, foreR: { rot: keys([[0, 70], [0.3, 100, 'in'], [0.5, -20], [1, -10]]) },
    phone: { opacity: keys([[0, 1, 'hold'], [0.48, 0]]) },
    body: { y: D, rot: keys([[0, 0], [0.3, 6, 'in'], [0.5, -6, 'out'], [1, -2]]) },
  })));
  // Springs to his feet: squash, jump, overshoot, land (one shot).
  def('standUp', 30, false, merge(face('excited', o), {
    body: { y: keys([[0, D, 'in'], [0.2, D * 1.15, 'out'], [0.5, -D * 0.6, 'in'], [0.75, 0, 'out'], [1, 0]]),
            sy: keys([[0, 1, 'in'], [0.2, 0.82, 'out'], [0.5, 1.15, 'in'], [0.75, 0.9, 'out'], [1, 1]]), sx: keys([[0, 1], [0.2, 1.12], [0.5, 0.9], [0.75, 1.08], [1, 1]]) },
    legL: { rot: keys([[0, 78, 'in'], [0.3, 40, 'out'], [0.55, 0], [1, 0]]), y: keys([[0, D * 0.15], [0.5, -D * 0.6, 'in'], [0.75, 0], [1, 0]]) },
    legR: { rot: keys([[0, -78, 'in'], [0.3, -40, 'out'], [0.55, 0], [1, 0]]), y: keys([[0, D * 0.15], [0.5, -D * 0.6, 'in'], [0.75, 0], [1, 0]]) },
    armL: { rot: keys([[0, -24], [0.5, 120, 'out'], [1, 20]]) }, armR: { rot: keys([[0, -120], [0.5, -120, 'out'], [1, -20]]) },
    hair: { rot: keys([[0, 0], [0.5, -30], [0.8, 20], [1, 0]]) },
  }));

  // ---- peeking into the frame (lean in from the left; mirror the actor to peek from the right) ----
  def('peek', 60, true, merge(face('neutral', o), { body: { rot: 16 }, legL: { rot: -6 }, legR: { rot: -10 }, armR: { rot: -20 }, head: { rot: swing(1, -2, 2) } }));
  def('peekNod', 44, true, merge(face('neutral', o), nod({ amp: 8, dip: 1.5 }), { body: { rot: 16 }, legL: { rot: -6 }, legR: { rot: -10 }, armR: { rot: -20 } }));
  def('peekScroll', 52, true, merge(nod({ amp: 6, dip: 1.2, n: 1 }), holdPhone, {
    body: { rot: 16 }, legL: { rot: -6 }, legR: { rot: -10 }, lidL: { y: L * 0.45 }, lidR: { y: L * 0.45 },
    pupilL: { y: keys([[0, (o.look || 3) * 0.8, 'hold'], [0.4, (o.look || 3) * 0.8, 'out'], [0.45, 0], [0.7, 0, 'out'], [0.75, (o.look || 3) * 0.8], [1, (o.look || 3) * 0.8]]) },
    pupilR: { y: keys([[0, (o.look || 3) * 0.8, 'hold'], [0.4, (o.look || 3) * 0.8, 'out'], [0.45, 0], [0.7, 0, 'out'], [0.75, (o.look || 3) * 0.8], [1, (o.look || 3) * 0.8]]) },
    foreR: { rot: keys([[0, 70, 'hold'], [0.2, 70, 'out'], [0.26, 78], [0.35, 70]]) },
  }));

  // ---- the crew ----
  // Celebrating too early: little jumps, arms up (loop).
  def('cheer', 18, true, merge(face('excited', o), {
    rig: { y: keys([[0, 0, 'out'], [0.5, -6, 'in'], [1, 0]]) }, body: { sy: keys([[0, 0.92, 'out'], [0.5, 1.06, 'in'], [1, 0.92]]) },
    armL: { rot: swing(1, 140, 160) }, armR: { rot: swing(1, -140, -160) }, foreL: { rot: -20 }, foreR: { rot: 20 },
  }));
  // A finger to the lips: wait! (one shot, hold).
  def('shush', 24, false, merge({ browL: { y: 2, rot: 16 }, browR: { y: 2, rot: -16 }, lidL: { y: L * 0.3 }, lidR: { y: L * 0.3 },
    armR: { rot: keys([[0, 0], [0.5, 150, 'out'], [1, 146]]) }, foreR: { rot: keys([[0, 0], [0.5, 150, 'out'], [1, 148]]) },
    head: { rot: keys([[0, 0], [0.5, 6], [1, 4]]) } }));
  // Hands off the trigger, a long breath in (one shot).
  def('putDown', 48, false, merge(face('poker', o), {
    armR: { rot: keys([[0, -60], [0.3, 0, 'out'], [1, 0]]) }, foreR: { rot: keys([[0, -30], [0.3, 0], [1, 0]]) },
    body: { sy: keys([[0, 1], [0.3, 0.97, 'inout'], [0.75, 1.07], [1, 1.05]]) }, head: { y: keys([[0, 0], [0.75, -1.5], [1, -1]]) },
    lidL: { y: keys([[0, L * 0.42], [0.75, L * 0.6], [1, L * 0.55]]) }, lidR: { y: keys([[0, L * 0.42], [0.75, L * 0.6], [1, L * 0.55]]) },
  }));
  // Rolling up imaginary sleeves, one arm then the other (loop).
  def('sleeves', 36, true, merge(face('angry', o), { vein: { opacity: 0 },
    armL: { rot: keys([[0, -30], [0.5, -30, 'hold'], [0.5, 10], [1, 10]]) }, foreL: { rot: keys([[0, -100], [0.5, -100, 'hold'], [0.5, 0], [1, 0]]) },
    armR: { rot: keys([[0, -10], [0.5, -10, 'hold'], [0.5, 30], [1, 30]]) }, foreR: { rot: keys([[0, 0], [0.5, 0, 'hold'], [0.5, 100], [1, 100]]) },
    handL: { rot: swing(2, -60, 60) }, foreL: { rot: keys([[0, -100], [0.12, -110], [0.25, -95], [0.37, -110], [0.5, -100, 'hold'], [0.5, 0], [1, 0]]) },
  }));
  // Cracking the knuckles: fists together, three jolts (one shot).
  def('knuckles', 40, false, merge(face('angry', o), {
    armL: { rot: -30 }, foreL: { rot: -95 }, armR: { rot: 30 }, foreR: { rot: 95 },
    foreL: { rot: keys([[0, -95], [0.3, -95, 'hold'], [0.32, -105, 'hold'], [0.36, -95, 'hold'], [0.5, -105, 'hold'], [0.54, -95, 'hold'], [0.7, -108, 'hold'], [0.74, -95]]) },
    body: { sy: keys([[0, 1, 'hold'], [0.3, 0.97, 'hold'], [0.36, 1, 'hold'], [0.5, 0.97, 'hold'], [0.54, 1, 'hold'], [0.7, 0.96, 'hold'], [0.74, 1]]) },
  }));
  // Stomping toward the lens, heavy steps (loop).
  def('stomp', 30, true, merge(face('angry', o), {
    rig: { y: keys([[0, 0, 'in'], [0.25, -3, 'in'], [0.5, 0, 'in'], [0.75, -3, 'in'], [1, 0]]) },
    body: { sy: keys([[0, 0.92, 'out'], [0.25, 1.03, 'in'], [0.5, 0.92, 'out'], [0.75, 1.03, 'in'], [1, 0.92]]), rot: swing(1, -3, 3) },
    legL: { rot: swing(1, 10, -4) }, legR: { rot: swing(1, 4, -10) },
    armL: { rot: swing(1, 10, 30) }, armR: { rot: swing(1, -30, -10) },
  }));
  // A tired walk (loop).
  def('walk', 40, true, merge(face('tired', o), {
    rig: { y: swing(2, 0, -2) }, legL: { rot: swing(1, 14, -14) }, legR: { rot: swing(1, 14, -14, 1) },
    armL: { rot: swing(1, -8, 8) }, armR: { rot: swing(1, -8, 8, 1) }, head: { rot: 3 },
  }));
  // Reach up and yank the rope down (one shot).
  def('pull', 30, false, merge(face('tired', o), {
    armR: { rot: keys([[0, -60], [0.35, -165, 'in'], [0.55, -60, 'out'], [1, -50]]) }, foreR: { rot: keys([[0, -10], [0.35, -6], [0.55, -20], [1, -20]]) },
    body: { sy: keys([[0, 1], [0.35, 1.05, 'in'], [0.55, 0.92, 'out'], [1, 0.97]]) },
  }));
  // Holding a boom pole up and to the left with both hands (loops; nod and poker variants).
  const boom = { armL: { rot: 150 }, foreL: { rot: 10 }, armR: { rot: 170 }, foreR: { rot: -30 } };
  def('boomHold', 80, true, merge(face('hopeful', o), boom, { body: { rot: swing(1, -1, 1) } }));
  def('boomNod', 28, true, merge(face('excited', o), nod({ amp: 12, dip: 2.5, body: 0.04 }), boom));
  def('boomPoker', 240, true, merge(face('poker', o), boom));

  return P;
}

const inputs = (o = {}) => {
  const k = o.look || 3;
  return {
    lookX: { type: 'number', default: 50, blend: { from: 0, to: 100, poses: [{ pupilL: { x: -k }, pupilR: { x: -k } }, { pupilL: { x: k }, pupilR: { x: k } }] } },
    lookY: { type: 'number', default: 50, blend: { from: 0, to: 100, poses: [{ pupilL: { y: -k * 0.7 }, pupilR: { y: -k * 0.7 } }, { pupilL: { y: k * 0.7 }, pupilR: { y: k * 0.7 } }] } },
  };
};

module.exports = { states, poses, switches, inputs, margin: { x: 40, top: 60, bottom: 10 }, blendMs: 120 };
