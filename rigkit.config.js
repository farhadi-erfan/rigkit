// The examples' build setup: `node bin/rigkit.js build` from this folder
// writes each example's animated SVG (examples/build/<name>.rigkit.js), and
// `node bin/rigkit.js check` confirms each matches its rig and config. Add
// The SVG is the output; --rive adds the optional Rive fallback export
// (needs your own `rive login`).
// A new character here starts with one state, idle (the biped-basic preset,
// the project default); the cat and mouse show the full biped preset's
// states, and the scout and the chest bring their own setups.
const biped = require('./js/presets/biped');
const basic = require('./js/presets/biped/basic');
const topdown = require('./js/presets/topdown');

module.exports = {
  ...basic,
  characters: [
    { rig: 'examples/cat/cat.rig.json', artboard: 'Cat', ...biped, options: { look: 2.6, headLimit: 110 } },
    { rig: 'examples/mouse/mouse.rig.json', artboard: 'Mouse', ...biped, options: { look: 1.8, headLimit: 80, simpleArms: true } },
    { rig: 'examples/scout/scout.rig.json', artboard: 'Scout', ...topdown },
    { rig: 'examples/chest/chest.rig.json', artboard: 'Chest', ...require('./examples/chest/anim') },
  ],
  out: 'examples/build',
  // Behaviors: examples/cat/behavior.json (the cat on its own) and a routine
  // for the pair. The actions are what an app would implement (the studio's
  // Behavior tab stubs them in its preview).
  behavior: {
    files: ['examples/behavior/pair.json'],
    actions: {
      enter: { actor: true, params: { side: { type: 'enum', values: ['left', 'right'] } }, doc: 'come on stage from a side' },
      exit: { actor: true, params: { side: { type: 'enum', values: ['left', 'right'] } }, doc: 'leave the stage' },
      runTo: { actor: true, params: { x: { type: 'number', min: 0, max: 1, required: true }, speed: { type: 'number', default: 480 } }, doc: 'run to x (0..1 of the stage width)' },
      say: { actor: true, params: { text: { type: 'string', required: true }, ms: { type: 'number', default: 1500 } }, doc: 'a speech bubble' },
      sfx: { params: { sound: { type: 'enum', values: ['boing', 'pop', 'squeak', 'chime'], required: true } }, doc: 'play a sound' },
      reachPointer: { actor: true, doc: 'get within a leap of the pointer; true if it got there' },
    },
    events: { shake: 'the pointer was shaken', click: 'the character was clicked', back: 'the user came back' },
    vars: { cursorSeen: 'boolean' },
  },
};
