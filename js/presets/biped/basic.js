// The basic biped preset: the biped's poses, mouth switch and inputs with only
// the everyday states, for a new project that will add its own (by hand, from
// motion capture or from the assistant). The full `biped` preset adds the moves
// the example cat and mouse use (pounce, taunt, splat, the ex-* stretches…).
//
//   const preset = require('rigkit/presets/biped-basic');
//   module.exports = { ...preset, characters: [...] };
//
// Take more from the full set by name:
//   const biped = require('rigkit/presets/biped');
//   states: { ...preset.states, sleep: biped.states.sleep },
'use strict';
const biped = require('./index');

// In this order: a state's number (the `state` input) is its position here.
const BASIC = ['idle', 'walk', 'run', 'wave', 'look', 'cheer', 'fall', 'sleep'];
const states = Object.fromEntries(BASIC.map((k) => [k, biped.states[k]]));

module.exports = { ...biped, states };
