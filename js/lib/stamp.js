// Keeps a character's .riv honest: after a successful publish, rigkit writes a
// stamp beside it, <name>.riv.json, recording the scene it was made from:
//
//   {
//     "rigkit": "0.3.0",            the rigkit version that published it
//     "name": "cat",
//     "artboard": "Cat",
//     "scene": "sha256:…",          hash of the scene.rml the .riv came from
//     "riv": "sha256:…",            hash of the .riv file itself
//     "published": "2026-…Z"
//   }
//
// The scene is regenerated from the current rig.json and config to compare,
// so a .riv is "stale" as soon as either changes, built or not. The same scene
// hash goes into the art module (art.meta.rive.scene), so the runtime can tell
// when a .riv and its art don't match.
'use strict';
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { readRig, setupFor } = require('./config');
const rive = require('./rive');

const VERSION = require('../../package.json').version;
const sha = (data) => 'sha256:' + crypto.createHash('sha256').update(data).digest('hex');
const stampOf = (riv) => riv + '.json';

function sceneHash(rig, setup, ch) {
  return sha(rive.scene(rig, setup, ch).rml);
}

function write(riv, { name, artboard, scene }) {
  const stamp = { rigkit: VERSION, name, artboard, scene, riv: sha(fs.readFileSync(riv)), published: new Date().toISOString() };
  fs.writeFileSync(stampOf(riv), JSON.stringify(stamp, null, 2) + '\n');
  return stamp;
}

function read(riv) {
  try {
    return JSON.parse(fs.readFileSync(stampOf(riv), 'utf8'));
  } catch (e) {
    return null;
  }
}

// Why one .riv (and its stamp) doesn't match `scene`, or null if it does.
function problem(riv, scene) {
  if (!fs.existsSync(riv)) return 'no .riv';
  const s = read(riv);
  if (!s) return 'no stamp (published before rigkit 0.3, or copied by hand)';
  if (s.scene !== scene) return 'out of date: the rig or the config changed since it was published';
  if (s.riv !== sha(fs.readFileSync(riv))) return 'the .riv was changed after it was published';
  return null;
}

// Every character's .riv against its current scene: [{name, riv, problem}],
// for `rigkit check` and the warnings of `rigkit build --no-publish`.
function check(cfg) {
  const out = [];
  for (const ch of cfg.characters) {
    let scene;
    try {
      scene = sceneHash(readRig(ch), setupFor(cfg, ch), ch);
    } catch (e) {
      out.push({ name: ch.name, riv: ch.rig, problem: e.message });
      continue;
    }
    const built = path.join(cfg.out, `${ch.name}.riv`);
    out.push({ name: ch.name, riv: built, problem: problem(built, scene) });
    if (ch.riv) out.push({ name: ch.name, riv: ch.riv, problem: problem(ch.riv, scene) });
    // The art module should carry the same scene, or the SVG fallback is out of date too.
    const art = path.join(cfg.out, `${ch.name}.rigkit.js`);
    if (!fs.existsSync(art)) out.push({ name: ch.name, riv: art, problem: 'not built' });
    else if (!fs.readFileSync(art, 'utf8').includes(JSON.stringify(scene))) out.push({ name: ch.name, riv: art, problem: 'out of date: run rigkit build' });
  }
  return out;
}

module.exports = { VERSION, sha, sceneHash, write, read, problem, check, stampOf };
