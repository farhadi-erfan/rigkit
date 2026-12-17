// Keeps a character's outputs honest. The art module (<name>.rigkit.js, the
// animated SVG) carries the hash of the scene it was built from (meta.scene).
// With the Rive export on, after a successful publish rigkit also writes a
// stamp beside the .riv, <name>.riv.json, recording the scene it was made from:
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

// Every character's outputs against its current scene: [{name, riv, problem,
// rive}], for `rigkit check`. The art module (<name>.rigkit.js, the animated
// SVG) is always checked. The .riv is checked where the Rive export is on
// (rive(ch) is true); elsewhere a .riv that exists but is stale is reported
// as a note (problem: null, note: ...), not a failure.
function check(cfg, rive = (ch) => (ch.rive != null ? !!ch.rive : !!cfg.rive)) {
  const out = [];
  for (const ch of cfg.characters) {
    let scene;
    try {
      scene = sceneHash(readRig(ch), setupFor(cfg, ch), ch);
    } catch (e) {
      out.push({ name: ch.name, riv: ch.rig, problem: e.message });
      continue;
    }
    // The art module: the animated SVG and the metadata every runtime path uses.
    const art = path.join(cfg.out, `${ch.name}.rigkit.js`);
    if (!fs.existsSync(art)) out.push({ name: ch.name, riv: art, problem: 'not built: run rigkit build' });
    else if (!fs.readFileSync(art, 'utf8').includes(JSON.stringify(scene))) out.push({ name: ch.name, riv: art, problem: 'out of date: the drawing or the settings changed since it was built; run rigkit build' });
    else out.push({ name: ch.name, riv: art, problem: null });
    // Its copy in the app (art: in the config) must be the same file.
    if (ch.art && fs.existsSync(art)) {
      const same = fs.existsSync(ch.art) && fs.readFileSync(ch.art).equals(fs.readFileSync(art));
      out.push({ name: ch.name, riv: ch.art, problem: same ? null : fs.existsSync(ch.art) ? 'the app\'s copy differs from the build: run rigkit build' : 'not copied yet: run rigkit build' });
    }
    const built = path.join(cfg.out, `${ch.name}.riv`);
    const targets = [built, ...(ch.riv ? [ch.riv] : [])];
    if (rive(ch)) {
      for (const t of targets) out.push({ name: ch.name, riv: t, problem: problem(t, scene), rive: true });
    } else {
      for (const t of targets) {
        if (!fs.existsSync(t)) continue;
        const p = problem(t, scene);
        if (p) out.push({ name: ch.name, riv: t, problem: null, note: `${p} (the Rive export is off; rigkit build --rive refreshes it)` });
      }
    }
  }
  // The runtime's copy in the app (runtime: in the config).
  if (cfg.runtime) {
    const src = path.join(__dirname, '..', 'runtime', 'rigkit.js');
    const same = fs.existsSync(cfg.runtime) && fs.readFileSync(cfg.runtime).equals(fs.readFileSync(src));
    out.push({ name: 'runtime', riv: cfg.runtime, problem: same ? null : fs.existsSync(cfg.runtime) ? 'differs from this rigkit\'s runtime: run rigkit build' : 'not copied yet: run rigkit build' });
  }
  return out;
}

module.exports = { VERSION, sha, sceneHash, write, read, problem, check, stampOf };
