// The chest's own animation setup (a character in rigkit.config.js can bring
// its own instead of the project's preset).
'use strict';
const { swing, keys } = require('../../js/lib/motion');

module.exports = {
  states: { closed: {}, open: {}, rattle: {} },
  poses: () => ({
    closed: { frames: 120, loop: true, parts: { body: { sy: swing(1, 1, 1.01) } } },
    // The lid swings back on its hinge (seen from above: it flips up and over),
    // the lock drops away and the glow comes up.
    open: {
      frames: 40,
      loop: false,
      parts: {
        lid: { sy: keys([[0, 1, 'in'], [0.45, -0.1, 'out'], [0.7, -0.7], [1, -0.6]]) },
        lock: { opacity: keys([[0, 1, 'linear'], [0.2, 0, 'hold'], [1, 0]]), y: keys([[0, 0], [0.2, 4], [1, 4]]) },
        glow: { opacity: keys([[0, 0, 'hold'], [0.35, 0, 'out'], [0.7, 1], [1, 1]]), sy: keys([[0, 0.6], [0.35, 0.6, 'out'], [0.8, 1.1], [1, 1]]) },
        body: { sx: keys([[0, 1], [0.35, 1.04], [0.6, 0.98], [1, 1]]), sy: keys([[0, 1], [0.35, 0.95], [0.6, 1.02], [1, 1]]) },
      },
    },
    // Locked: it rattles.
    rattle: { frames: 24, loop: true, parts: { body: { rot: swing(3, -4, 4, 0, 'linear'), y: swing(6, 0, -1.5, 0, 'linear') }, lid: { y: swing(6, 0, -1, 0, 'linear') } } },
  }),
  switches: {},
  inputs: {},
  anchor: 'center',
  margin: { x: 16, top: 20, bottom: 12 },
};
