// The examples' build setup: `node bin/rigkit.js build` from this folder
// publishes each example's .riv (needs your own `rive login`), then
// `node bin/rigkit.js check` confirms every .riv matches its rig and config.
// The cat and mouse use the biped preset (the project default here); the
// scout and the chest bring their own setups.
const biped = require('./js/presets/biped');
const topdown = require('./js/presets/topdown');

module.exports = {
  ...biped,
  characters: [
    { rig: 'examples/cat/cat.rig.json', artboard: 'Cat', options: { look: 2.6, headLimit: 110 } },
    { rig: 'examples/mouse/mouse.rig.json', artboard: 'Mouse', options: { look: 1.8, headLimit: 80, simpleArms: true } },
    { rig: 'examples/scout/scout.rig.json', artboard: 'Scout', ...topdown },
    { rig: 'examples/chest/chest.rig.json', artboard: 'Chest', ...require('./examples/chest/anim') },
  ],
  out: 'examples/build',
};
