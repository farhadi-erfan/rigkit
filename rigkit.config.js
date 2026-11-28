// The examples' build setup: `node bin/rigkit.js build` from this folder.
const biped = require('./js/presets/biped');

module.exports = {
  ...biped,
  characters: [
    { rig: 'examples/cat/cat.rig.json', artboard: 'Cat', options: { look: 2.6, headLimit: 110 } },
    { rig: 'examples/mouse/mouse.rig.json', artboard: 'Mouse', options: { look: 1.8, headLimit: 80, simpleArms: true } },
  ],
  out: 'examples/build',
};
