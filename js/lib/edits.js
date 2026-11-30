// Edits made in the studio (rigkit editor), kept as small data files next to
// the character's rig and merged on top of it by `rigkit build`, `rigkit check`
// and the studio. draw.py (or a rig.json from elsewhere) stays the source of
// the shapes; nothing here is written back into it.
//
//   <character folder>/edits/pivots.json   joint overrides, in rig units:
//     { "armR": [41.2, 52.0], "head": [60, 48] }
//
//   <character folder>/edits/poses.json    pose overrides and new states:
//     {
//       "wave":  { "parts": { "armR": { "rot": [{"t": 0, "v": 0}, {"t": 0.5, "v": -130}, {"t": 1, "v": 0}] } } },
//       "dance": { "frames": 60, "loop": true, "view": "front",
//                  "parts": { "torso": { "rot": [{"t": 0, "v": -8}, {"t": 0.5, "v": 8}, {"t": 1, "v": -8}] } } }
//     }
//   A state that exists gets its channels replaced, channel by channel (and
//   frames / loop if given); a new name becomes a new state, added after the
//   project's states (with `view` for characters whose states pick the view).
//   Channel values are as in a pose table: a number (held) or keys
//   [{t, v, ease?}], t from 0 to 1, ease 'inout' (default), 'in', 'out',
//   'linear' or 'hold'.
//
// The folder is the one holding the character's rig.json (ch.rig).
'use strict';
const fs = require('fs');
const path = require('path');

const dirOf = (ch) => path.join(path.dirname(ch.rig), 'edits');
const fileOf = (ch, kind) => path.join(dirOf(ch), `${kind}.json`);

function read(ch, kind) {
  const f = fileOf(ch, kind);
  if (!fs.existsSync(f)) return {};
  try {
    return JSON.parse(fs.readFileSync(f, 'utf8'));
  } catch (e) {
    throw new Error(`${path.relative(process.cwd(), f)} is not valid JSON: ${e.message}`);
  }
}

function write(ch, kind, data) {
  if (!['pivots', 'poses'].includes(kind)) throw new Error('edits are pivots or poses');
  validate(kind, data);
  fs.mkdirSync(dirOf(ch), { recursive: true });
  const f = fileOf(ch, kind);
  if (!Object.keys(data).length) {
    fs.rmSync(f, { force: true });
    return null;
  }
  fs.writeFileSync(f, JSON.stringify(data, null, 2) + '\n');
  return f;
}

const isKeys = (v) => Array.isArray(v) && v.length > 0 && v.every((k) => k && typeof k.t === 'number' && typeof k.v === 'number' && k.t >= 0 && k.t <= 1);
const CHANNELS = ['rot', 'x', 'y', 'sx', 'sy', 'opacity'];
function validate(kind, data) {
  if (!data || typeof data !== 'object' || Array.isArray(data)) throw new Error(`${kind}: expected an object`);
  if (kind === 'pivots') {
    for (const [k, v] of Object.entries(data)) if (!Array.isArray(v) || v.length !== 2 || !v.every(Number.isFinite)) throw new Error(`pivots.${k}: expected [x, y]`);
    return;
  }
  for (const [state, e] of Object.entries(data)) {
    if (!/^[\w-]+$/.test(state)) throw new Error(`poses: bad state name "${state}"`);
    if (e.frames != null && !(Number.isInteger(e.frames) && e.frames > 0)) throw new Error(`poses.${state}.frames: a whole number`);
    for (const [part, chs] of Object.entries(e.parts || {})) {
      for (const [ch, v] of Object.entries(chs)) {
        if (!CHANNELS.includes(ch)) throw new Error(`poses.${state}.${part}: unknown channel "${ch}"`);
        if (typeof v !== 'number' && !isKeys(v)) throw new Error(`poses.${state}.${part}.${ch}: a number or keys [{t, v, ease}]`);
      }
    }
  }
}

// The rig with pivot overrides applied (a copy).
function applyPivots(rig, pivots) {
  if (!pivots || !Object.keys(pivots).length) return rig;
  const out = JSON.parse(JSON.stringify(rig));
  const walk = (n) => {
    if (n.kind !== 'part') return;
    if (pivots[n.name]) n.pivot = pivots[n.name].slice();
    n.children.forEach(walk);
  };
  Object.values(out.views).forEach(walk);
  return out;
}

// The animation setup with pose overrides and new states merged in.
function applyPoses(setup, poses) {
  if (!poses || !Object.keys(poses).length) return setup;
  const base = setup.poses;
  const states = { ...setup.states };
  for (const [name, e] of Object.entries(poses)) if (!states[name]) states[name] = e.view ? { view: e.view } : {};
  return {
    ...setup,
    states,
    poses: (o) => {
      const P = { ...(typeof base === 'function' ? base(o) : base) };
      for (const [name, e] of Object.entries(poses)) {
        const was = P[name] || { frames: 60, loop: true, parts: {} };
        const parts = { ...was.parts };
        for (const [part, chs] of Object.entries(e.parts || {})) {
          // Keys as the pose helpers make them: sorted, with an ease (inout by default).
          const norm = Object.fromEntries(Object.entries(chs).map(([ch, v]) => [ch, typeof v === 'number' ? v
            : v.map((k) => ({ t: k.t, v: k.v, ease: k.ease || 'inout' })).sort((a, b) => a.t - b.t)]));
          parts[part] = { ...(parts[part] || {}), ...norm };
        }
        P[name] = { ...was, frames: e.frames || was.frames, loop: e.loop != null ? e.loop : was.loop, parts };
      }
      return P;
    },
  };
}

module.exports = { dirOf, fileOf, read, write, applyPivots, applyPoses, validate };
