// The biped preset: states, poses, mouth switch and inputs for characters
// built with rigkit.biped (Python). Spread it into a project config and
// override what you need:
//
//   const biped = require('rigkit/presets/biped');
//   module.exports = { ...biped, characters: [...] };
//
// Character options it reads: headLimit, simpleArms, maskPark (poses.js),
// look (how far the pupils travel, rig units; default 2.5).
'use strict';
const states = require('./states');
const { poses } = require('./poses');

const switches = {
  mouth: {
    default: 'smile',
    options: {
      smile: ['mSmile', 'smSmile'],
      flat: ['mFlat', 'smFlat'],
      wavy: ['mWavy', 'smFlat'],
      open: ['mOpen', 'smOpen'],
      pant: ['mPant', 'smOpen'],
    },
  },
};

const inputs = (o = {}) => {
  const pr = o.look != null ? o.look : 2.5;
  return {
    // Gaze: 0 = left/up, 50 = ahead, 100 = right/down.
    lookX: { type: 'number', default: 50, blend: { from: 0, to: 100, poses: [{ pupils: { x: -pr } }, { pupils: { x: pr } }] } },
    lookY: { type: 'number', default: 50, blend: { from: 0, to: 100, poses: [{ pupils: { y: -pr }, sPupil: { y: -pr } }, { pupils: { y: pr }, sPupil: { y: pr } }] } },
    // Heading: 1 right, -1 left (mirrors every view that faces a way: profile, three-quarter, diagonal).
    dir: { type: 'number', default: 1, toggle: { when: ['lessThan', 0], on: { sideFlip: { sx: -1 } }, off: { sideFlip: { sx: 1 } }, ms: 90 } },
    // One paw up (holding a sign), over whatever the body is doing.
    holding: { type: 'boolean', default: false, toggle: { when: ['equal', true], on: { armR: { rot: -150 }, foreR: { rot: 0 }, sArmN: { rot: -165 }, sForeN: { rot: 0 } }, ms: 120 } },
  };
};

module.exports = { states, poses, switches, inputs };
