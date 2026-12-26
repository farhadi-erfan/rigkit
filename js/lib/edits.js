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
//   "switches": {"mouth": "open"} picks a state's expression.
//
//   <character folder>/edits/inputs.json   new inputs (blend or toggle), as in a
//     config's inputs: { "wag": { "type": "number", "default": 0, "blend": { "from": 0, "to": 100, "poses": [{}, {"tail": {"rot": 30}}] } } }
//
//   <character folder>/edits/labels.json   the studio's names for parts
//     (display only; ids don't change): { "sArmN": "Back arm" } (labels.js)
//
//   <character folder>/edits/paint.json    colours and outline widths: a
//     palette swap and per-path paint (paint.js)
//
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

// Labels, pivots and paint live in the character's parts document (partdoc.js).
const PD = () => require('./partdoc');
const inDoc = (kind) => kind === 'labels' || kind === 'pivots' || kind === 'paint';
function read(ch, kind) {
  if (inDoc(kind)) return PD().get(path.dirname(ch.rig), kind);
  const f = fileOf(ch, kind);
  if (!fs.existsSync(f)) return {};
  try {
    return JSON.parse(fs.readFileSync(f, 'utf8'));
  } catch (e) {
    throw new Error(`${path.relative(process.cwd(), f)} is not valid JSON: ${e.message}`);
  }
}

function write(ch, kind, data) {
  if (!['pivots', 'poses', 'inputs', 'expressions', 'labels', 'paint', 'views'].includes(kind)) throw new Error('edits are pivots, poses, inputs, expressions, labels, paint or views');
  if (kind === 'paint') data = require('./paint').validate(data);
  validate(kind, data);
  if (inDoc(kind)) return PD().put(path.dirname(ch.rig), kind, data);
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
  if (kind === 'labels') return require('./labels').validate(data);
  if (kind === 'paint') return require('./paint').validate(data);
  if (kind === 'expressions') {
    for (const [group, g] of Object.entries(data)) {
      if (!/^\w+$/.test(group)) throw new Error(`expressions: bad group name "${group}"`);
      if (!g || typeof g.options !== 'object') throw new Error(`expressions.${group}.options: {option: [part names]}`);
      if (g.turn !== undefined && !(Array.isArray(g.turn) && g.turn.every((t) => t && typeof t.part === 'string' && typeof t.tip === 'string' && g.options[t.up] && g.options[t.down]))) throw new Error(`expressions.${group}.turn: [{part, tip, up, down}], up and down options of ${group}`);
      for (const [opt, parts] of Object.entries(g.options)) {
        if (!/^[\w-]+$/.test(opt)) throw new Error(`expressions.${group}: bad option name "${opt}"`);
        if (!Array.isArray(parts) || !parts.every((p) => typeof p === 'string')) throw new Error(`expressions.${group}.options.${opt}: a list of part names`);
      }
    }
    return;
  }
  if (kind === 'inputs') {
    const pose = (p, where) => {
      for (const [part, chs] of Object.entries(p || {})) for (const [ch, v] of Object.entries(chs)) {
        if (!CHANNELS.includes(ch) || typeof v !== 'number') throw new Error(`${where}.${part}.${ch}: a channel (rot, x, y, sx, sy, opacity) with a number`);
      }
    };
    for (const [name, d] of Object.entries(data)) {
      if (!/^\w+$/.test(name)) throw new Error(`inputs: bad name "${name}"`);
      if (d.blendMs != null && !(typeof d.blendMs === 'number' && d.blendMs >= 0 && d.blendMs <= 5000)) throw new Error(`inputs.${name}.blendMs: milliseconds, 0 to 5000`);
      if (!d.blend && !d.toggle && d.blendMs != null && Object.keys(d).every((k) => k === 'blendMs')) continue; // only its transition: for an input the project defines
      if (d.blend) { if (!Array.isArray(d.blend.poses) || d.blend.poses.length !== 2) throw new Error(`inputs.${name}.blend.poses: [a, b]`); d.blend.poses.forEach((p, i) => pose(p, `inputs.${name}.blend.poses[${i}]`)); }
      else if (d.toggle) { if (!Array.isArray(d.toggle.when) || d.toggle.when.length !== 2) throw new Error(`inputs.${name}.toggle.when: [op, value]`); pose(d.toggle.on, `inputs.${name}.toggle.on`); }
      else throw new Error(`inputs.${name}: a blend or a toggle`);
    }
    return;
  }
  if (kind === 'pivots') {
    for (const [k, v] of Object.entries(data)) if (!Array.isArray(v) || v.length !== 2 || !v.every(Number.isFinite)) throw new Error(`pivots.${k}: expected [x, y]`);
    return;
  }
  for (const [state, e] of Object.entries(data)) {
    if (!/^[\w-]+$/.test(state)) throw new Error(`poses: bad state name "${state}"`);
    if (e.frames != null && !(Number.isInteger(e.frames) && e.frames > 0)) throw new Error(`poses.${state}.frames: a whole number`);
    for (const [part, chs] of Object.entries(e.parts || {})) {
      for (const [ch, v] of Object.entries(chs)) {
        if (!CHANNELS.includes(ch) && !/^k:[a-zA-Z][a-zA-Z0-9-]*$/.test(ch)) throw new Error(`poses.${state}.${part}: unknown channel "${ch}" (rot, x, y, sx, sy, opacity, or k:<key shape> for a dynamic layer)`);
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
  for (const [name, e] of Object.entries(poses)) {
    if (!states[name]) states[name] = e.view ? { view: e.view } : {};
    else if (e.view) states[name] = { ...states[name], view: e.view }; // the studio's View: the state plays on another view
    if (e.switches) states[name] = { ...states[name], ...e.switches }; // e.g. {mouth: 'open'}
  }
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
        // ground: rig units travelled per cycle (from-mocap saves it), for rigkit gait.
        P[name] = { ...was, frames: e.frames || was.frames, loop: e.loop != null ? e.loop : was.loop, ...(e.ground != null ? { ground: e.ground } : {}), parts };
      }
      return P;
    },
  };
}

// The animation setup with the studio's new inputs added (edits/inputs.json:
// {name: {type, default, blend: {from, to, poses: [a, b]}} or {..., toggle: {when: [op, v], on}}}).
function applyInputs(setup, inputs) {
  if (!inputs || !Object.keys(inputs).length) return setup;
  const base = setup.inputs;
  return { ...setup, inputs: (o) => {
    const b = typeof base === 'function' ? base(o) : base || {};
    const out = { ...b };
    for (const [n, d] of Object.entries(inputs)) out[n] = d && !d.blend && !d.toggle && d.blendMs != null ? (b[n] ? { ...b[n], blendMs: d.blendMs } : out[n]) : d;
    for (const n of Object.keys(out)) if (out[n] == null) delete out[n]; // null: removed (a project's or a character's edit)
    return out;
  } };
}

// The setup with new expression options (edits/expressions.json): an option
// added to a switch group the project has (mouth), or a new group:
//   { "mouth": { "options": { "frown": ["mFrown"] } },
//     "eyes":  { "default": "open", "options": { "open": ["eyes"], "wink": ["eWink"] } } }
// The parts are the character's own or ones added in the Parts tab (edits/parts.json).
function applyExpressions(setup, ex) {
  if (!ex || !Object.keys(ex).length) return setup;
  const switches = { ...(setup.switches || {}) };
  for (const [group, g] of Object.entries(ex)) {
    const was = switches[group];
    switches[group] = was
      ? { ...was, options: { ...was.options, ...g.options }, ...(g.turn ? { turn: g.turn } : {}) }
      : { default: g.default || Object.keys(g.options)[0], options: { ...g.options }, ...(g.turn ? { turn: g.turn } : {}) };
  }
  return { ...setup, switches };
}

module.exports = { dirOf, fileOf, read, write, applyPivots, applyPoses, applyInputs, applyExpressions, validate };
