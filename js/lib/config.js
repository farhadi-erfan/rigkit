// Loads a project's rigkit.config.js and fills in defaults.
//
//   const biped = require('rigkit/presets/biped');
//   module.exports = {
//     ...biped,                       // states, poses, switches, inputs
//     characters: [
//       { rig: 'characters/cat/cat.rig.json', artboard: 'Cat', options: { look: 2.6 }, riv: 'public/cat.riv' },
//     ],
//     out: 'rigkit-build',            // where build output goes
//   };
//
// Per character: rig (required; path from the config file), artboard (Rive
// artboard name, default the capitalised name), options (handed to poses() and
// inputs()), riv (optional: where `rigkit build --publish` copies the .riv).
'use strict';
const fs = require('fs');
const path = require('path');

const DEFAULTS = {
  out: 'rigkit-build',
  stateMachine: 'Main',
  margin: { x: 40, top: 30 }, // artboard room round the box, rig units
  blendMs: 110, // cross-fade between states
  switches: {},
  inputs: {},
};

function load(file) {
  const abs = path.resolve(file || 'rigkit.config.js');
  if (!fs.existsSync(abs)) throw new Error(`no config at ${abs} (run \`rigkit init\` to make one)`);
  delete require.cache[abs];
  const raw = require(abs);
  const dir = path.dirname(abs);
  const cfg = { ...DEFAULTS, ...raw, margin: { ...DEFAULTS.margin, ...(raw.margin || {}) } };
  for (const k of ['states', 'poses']) if (!cfg[k]) throw new Error(`config: "${k}" is missing (spread a preset, e.g. ...require('rigkit/presets/biped'))`);
  cfg.out = path.resolve(dir, cfg.out);
  cfg.characters = (raw.characters || []).map((c) => {
    if (!c.rig) throw new Error('config: every character needs `rig`, the path of its .rig.json');
    const rigPath = path.resolve(dir, c.rig);
    const name = c.name || path.basename(rigPath).replace(/\.rig\.json$/, '');
    return {
      ...c,
      name,
      rig: rigPath,
      artboard: c.artboard || name[0].toUpperCase() + name.slice(1),
      options: c.options || {},
      riv: c.riv ? path.resolve(dir, c.riv) : null,
    };
  });
  cfg.root = dir;
  return cfg;
}

function readRig(ch) {
  if (!fs.existsSync(ch.rig)) throw new Error(`${ch.rig} not found: run the character's draw script first`);
  const rig = JSON.parse(fs.readFileSync(ch.rig, 'utf8'));
  if (rig.rigkit !== 1) throw new Error(`${ch.rig} is not a rigkit rig (expected "rigkit": 1)`);
  return { ...rig, name: ch.name };
}

module.exports = { load, readRig, DEFAULTS };
