// The basic biped preset: the biped's poses, mouth switch and inputs with one
// state, idle, for a new project that adds its own (in the studio's Motion
// library: motion capture, or the full preset's states under "rigkit (ours)";
// by hand; or from the assistant). The full `biped` preset has all 34 (walk,
// run, pounce, taunt, splat, the ex-* stretches…).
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
const BASIC = ['idle'];
const states = Object.fromEntries(BASIC.map((k) => [k, biped.states[k]]));

// Its variables: the gaze (lookX, lookY) and the heading (dir, side view). The
// full preset's "holding" (a paw up) is the example game's own, so it isn't here.
const inputs = (o) => { const all = biped.inputs(o); delete all.holding; return all; };

module.exports = { ...biped, states, inputs };
