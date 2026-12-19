// The props' states (60 fps, rig units: 1 = 5 stage px).
'use strict';
const { swing, keys } = require('../../../js/lib/motion');

const bulbs = (n) => ({ bulbs: { opacity: keys([[0, 1, 'hold'], [0.5, 0.55, 'hold'], [1, 1]]) } });

const billboard = {
  states: { still: {}, roll: {}, stuck: {}, reveal: {}, revealed: {} },
  poses: () => ({
    still: { frames: 120, loop: true, parts: {} },
    // Rolling: wheels turn, the frame wobbles and the curtain sways behind.
    roll: { frames: 30, loop: true, parts: {
      wheelL: { rot: keys([[0, 0, 'linear'], [1, 360]]) }, wheelR: { rot: keys([[0, 0, 'linear'], [1, 360]]) },
      frame: { rot: swing(2, -0.8, 0.8), y: swing(2, 0, -1) }, curtain: { rot: swing(1, 1, -1) }, rope: { rot: swing(1, -4, 6) } } },
    // One wheel jams: the frame lurches and shudders.
    stuck: { frames: 20, loop: true, parts: {
      wheelL: { rot: swing(2, -6, 6, 0, 'linear') }, frame: { rot: swing(2, -2, 1.5, 0, 'linear') }, rope: { rot: swing(1, -8, 8) } } },
    // The curtain is yanked up (one shot), then hangs gathered.
    reveal: { frames: 30, loop: false, parts: {
      curtain: { sy: keys([[0, 1, 'in'], [0.45, 0.05, 'out'], [0.65, 0.16], [0.82, 0.07], [1, 0.1]]) },
      rope: { y: keys([[0, 0, 'in'], [0.45, -60], [1, -56]]), sy: keys([[0, 1], [0.45, 0.4], [1, 0.42]]) },
      bulbs: { opacity: keys([[0, 1, 'hold'], [0.5, 0.3, 'hold'], [0.6, 1, 'hold'], [0.7, 0.3, 'hold'], [0.8, 1]]) },
      frame: { rot: keys([[0, 0], [0.45, 1.5], [0.7, -0.8], [1, 0]]) } } },
    revealed: { frames: 60, loop: true, parts: { curtain: { sy: 0.1 }, rope: { y: -56, sy: 0.42 }, ...bulbs() } },
  }),
  switches: {}, inputs: {}, margin: { x: 20, top: 20, bottom: 10 }, blendMs: 120,
};

const spot = {
  states: { off: {}, on: {}, flicker: {}, wrong: {}, swing: {} },
  poses: () => ({
    off: { frames: 60, loop: true, parts: {} },
    on: { frames: 20, loop: false, parts: { glow: { opacity: keys([[0, 0, 'hold'], [0.15, 1, 'hold'], [0.3, 0.2, 'hold'], [0.4, 1]]) }, lamp: { rot: keys([[0, -2], [0.3, 2], [1, 0]]) } } },
    flicker: { frames: 40, loop: true, parts: { glow: { opacity: keys([[0, 1, 'hold'], [0.3, 0.15, 'hold'], [0.36, 1, 'hold'], [0.7, 0.4, 'hold'], [0.74, 1]]) } } },
    // Pointing the wrong way (at the ceiling), on.
    wrong: { frames: 30, loop: false, parts: { glow: { opacity: 1 }, lamp: { rot: keys([[0, 0, 'out'], [0.5, 38], [1, 34]]) } } },
    // Swinging back to the right place.
    swing: { frames: 24, loop: false, parts: { glow: { opacity: 1 }, lamp: { rot: keys([[0, 34, 'inout'], [0.7, -4], [1, 0]]) } } },
  }),
  switches: {}, inputs: {}, margin: { x: 20, top: 20, bottom: 10 }, blendMs: 100,
};

const cannon = {
  states: { idle: {}, roll: {}, armed: {}, puff: {} },
  poses: () => ({
    idle: { frames: 60, loop: true, parts: {} },
    roll: { frames: 24, loop: true, parts: { cwheelL: { rot: keys([[0, 0, 'linear'], [1, 360]]) }, cwheelR: { rot: keys([[0, 0, 'linear'], [1, 360]]) },
                                            cart: { y: swing(2, 0, -1.2) }, barrel: { rot: swing(1, -2, 2) } } },
    // Armed: it trembles with promise.
    armed: { frames: 8, loop: true, parts: { barrel: { rot: swing(1, -1.2, 1.2, 0, 'linear') }, cart: { x: swing(1, -0.3, 0.3, 0, 'linear') }, button: { sy: 0.9 } } },
    // The pathetic shot: a recoil the size of a hiccup and one tiny puff.
    puff: { frames: 60, loop: false, parts: {
      button: { sy: keys([[0, 0.6], [0.1, 1]]) },
      barrel: { rot: keys([[0, 0, 'out'], [0.08, 4], [0.25, -1], [0.4, 0]]) },
      puff: { opacity: keys([[0, 0, 'hold'], [0.08, 1], [0.6, 1, 'in'], [1, 0]]), sx: keys([[0, 0.3, 'out'], [0.2, 1], [1, 1.2]]), sy: keys([[0, 0.3, 'out'], [0.2, 1], [1, 1.1]]), y: keys([[0, 0], [1, -8]]) } } },
  }),
  switches: {}, inputs: {}, margin: { x: 20, top: 20, bottom: 10 }, blendMs: 100,
};

// The end card (shown and hidden by the scene): one still state.
const card = {
  states: { still: {} },
  poses: () => ({ still: { frames: 60, loop: true, parts: {} } }),
  switches: {}, inputs: {}, margin: { x: 0, top: 0, bottom: 0 }, blendMs: 0,
};

module.exports = { billboard, spot, cannon, card };
