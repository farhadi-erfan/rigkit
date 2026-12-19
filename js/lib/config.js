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
// inputs()), art (optional: where `rigkit build` also copies <name>.rigkit.js,
// e.g. into the app's source), riv (optional: where `rigkit build --rive` copies
// the .riv). Top level: runtime (optional: where `rigkit build` copies
// runtime/rigkit.js, the player the app loads).
//
// A character can also bring its own animation setup, replacing the
// project's: states, poses, switches, inputs, plus margin, anchor,
// stateMachine, viewModel, blendMs. Spread a preset there for a character
// that moves differently from the rest (a prop next to characters, say):
//   { rig: 'props/chest/chest.rig.json', ...require('./props/chest/anim') }
//
// anchor: 'bottom' (default: stands on the box's bottom edge) or 'center'
// (top-down characters and props: the box's centre is its place). The runtime
// reports it; margin gives the Rive artboard room on each side
// ({x, top, bottom}, rig units).
'use strict';
const fs = require('fs');
const path = require('path');
const E = require('./edits');
const WARNED = new Set();

const DEFAULTS = {
  out: 'rigkit-build',
  stateMachine: 'Main',
  margin: { x: 40, top: 30, bottom: 0 }, // artboard room round the box, rig units
  anchor: 'bottom',
  blendMs: 110, // cross-fade between states
  switches: {},
  inputs: {},
};

// What a character can set for itself instead of taking the project's.
const OWN = ['states', 'poses', 'switches', 'inputs', 'margin', 'anchor', 'stateMachine', 'viewModel', 'blendMs'];

// rigkit's own code stays cached even when it sits inside the project (a copy
// of rigkit in the project, or a project inside rigkit's repo): its modules
// hold live state, such as whether an agent is connected.
const KIT_ROOT = (() => { const d = path.resolve(__dirname, '..', '..'); try { return fs.realpathSync(d); } catch (e) { return d; } })();
const OWN_CODE = ['js', 'bin', 'python', 'editor'].map((d) => path.join(KIT_ROOT, d) + path.sep);

// require() a rigkit.config.js afresh, with an error that says what to do
// when it doesn't load (most often: rigkit itself isn't installed there).
function requireConfig(abs) {
  // The config and everything it pulls in from the project (its pose tables,
  // say) load afresh, so a running studio sees a new character or state
  // without a restart. Packages (node_modules) stay cached.
  // require.cache is keyed by the real path (macOS's /var is /private/var).
  const real = (() => { try { return fs.realpathSync(abs); } catch (e) { return abs; } })();
  const dir = path.dirname(real) + path.sep;
  for (const k of Object.keys(require.cache)) if (k === abs || k === real || (k.startsWith(dir) && !k.includes(`${path.sep}node_modules${path.sep}`) && !OWN_CODE.some((d) => k.startsWith(d)))) delete require.cache[k];
  try { return require(abs); } catch (e) {
    const rel = path.basename(abs);
    const m = e && e.code === 'MODULE_NOT_FOUND' && /Cannot find module '([^']+)'/.exec(e.message);
    let msg;
    if (m && /^rigkit(\/|$)/.test(m[1])) msg = `${rel} didn't load: it needs ${m[1]}, and rigkit isn't installed in ${path.dirname(abs)}. Add it (npm install --save-dev rigkit), then npm install.`;
    else if (m) msg = `${rel} didn't load: it needs ${m[1]}, which isn't installed in ${path.dirname(abs)} (npm install).`;
    else msg = `${rel} didn't load: ${String((e && e.message) || e).split('\n')[0]}`;
    throw Object.assign(new Error(msg), { configError: true, cause: e });
  }
}

function load(file) {
  const abs = path.resolve(file || 'rigkit.config.js');
  if (!fs.existsSync(abs)) throw new Error(`no config at ${abs} (run \`rigkit init\` to make one)`);
  const raw = requireConfig(abs);
  const dir = path.dirname(abs);
  const cfg = { ...DEFAULTS, ...raw, margin: { ...DEFAULTS.margin, ...(raw.margin || {}) } };
  cfg.out = path.resolve(dir, cfg.out);
  cfg.runtime = raw.runtime ? path.resolve(dir, raw.runtime) : null; // where rigkit build also copies runtime/rigkit.js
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
      art: c.art ? path.resolve(dir, c.art) : null, // where rigkit build also copies <name>.rigkit.js
    };
  });
  for (const c of cfg.characters) {
    const s = setupFor(cfg, c);
    for (const k of ['states', 'poses']) {
      if (!s[k]) throw new Error(`config: "${k}" is missing for ${c.name} (spread a preset, e.g. ...require('rigkit/presets/biped'))`);
    }
  }
  cfg.root = dir;
  return cfg;
}

// The animation setup for one character: the project's, with whatever the
// character sets itself on top.
// The character's studio edits (edits/poses.json beside its rig) go on top.
function setupFor(cfg, ch, { edits = true } = {}) {
  const s = { ...cfg };
  for (const k of OWN) if (ch[k] !== undefined) s[k] = ch[k];
  s.margin = { ...DEFAULTS.margin, ...(cfg.margin || {}), ...(ch.margin || {}) };
  if (!edits) return s;
  // Part renames (edits/names.json): the project's poses still name draw.py's parts.
  const N = require('./names');
  // The project's variables (rigkit.project.json "inputs"): {name: null} drops one the config or its preset defines.
  let pin = null;
  try { const pj = require('./project').read(path.join(cfg.root || '.', 'rigkit.config.js')); pin = pj && pj.inputs; } catch (e) { /* no project settings, or unreadable: the config's inputs */ }
  const named = E.applyInputs(N.translateSetup(s, N.read(path.dirname(ch.rig))), pin);
  // The project's view kinds (rigkit.project.json "views.drawn"): which view stands in for a missing one.
  try { const pj = require('./project').read(path.join(cfg.root || '.', 'rigkit.config.js')); if (pj && pj.views && pj.views.drawn) named.viewKinds = Object.fromEntries(require('./project').viewsOfSettings(pj).map((v) => [v.name, v.kind])); } catch (e) { /* names say the kinds */ }
  // Shape variants (edits/parts.json) are expression groups of their own, under the saved expressions.
  const vsw = require('./partedits').variantSwitches(require('./partedits').read(path.dirname(ch.rig)));
  const ex = E.read(ch, 'expressions');
  for (const [g, d] of Object.entries(vsw)) ex[g] = ex[g] ? { ...d, ...ex[g], options: { ...d.options, ...(ex[g].options || {}) } } : d;
  const V = require('./views');
  const out = V.applySetup(E.applyExpressions(E.applyInputs(E.applyPoses(named, E.read(ch, 'poses')), E.read(ch, 'inputs')), ex), V.read(E, ch));
  // A state may still pick an expression option whose edit was undone: drop that choice.
  const states = {};
  for (const [name, st] of Object.entries(out.states || {})) {
    const keep = { ...st };
    for (const [k, v] of Object.entries(st)) {
      const sw = (out.switches || {})[k];
      const bad = sw && (Array.isArray(v) ? v.map((x) => x && x.v).filter((o) => !sw.options[o]) : sw.options[v] ? [] : [v]);
      if (bad && bad.length) {
        if (Array.isArray(v)) { const ok = v.filter((x) => x && sw.options[x.v]); if (ok.length) keep[k] = ok; else delete keep[k]; } else delete keep[k];
        const m = `edits/poses.json: "${name}" picks ${k} "${bad.join('", "')}", which doesn't exist (any more); ${Array.isArray(v) ? 'dropped those keys' : 'using the default'}`;
        if (!WARNED.has(ch.name + m)) { WARNED.add(ch.name + m); console.warn(`rigkit: ${ch.name}: ${m}`); }
      }
    }
    states[name] = keep;
  }
  return { ...out, states };
}

function readRig(ch, { edits = true, paint = true, warn: tell = null } = {}) {
  if (!fs.existsSync(ch.rig)) throw new Error(`${ch.rig} not found: run the character's draw script first`);
  const rig = JSON.parse(fs.readFileSync(ch.rig, 'utf8'));
  if (rig.rigkit !== 1) throw new Error(`${ch.rig} is not a rigkit rig (expected "rigkit": 1)`);
  // The character's studio edits (edits/pivots.json beside its rig) go on top.
  if (!edits) return { ...rig, name: ch.name };
  // Parts-layout edits (edits/parts.json, edited shapes), then pivot overrides.
  const warn = tell || ((m) => { if (!WARNED.has(m)) { WARNED.add(m); console.warn(`rigkit: ${ch.name}: ${m}`); } });
  const withParts = require('./partedits').apply(rig, path.dirname(ch.rig), warn);
  // Renames (edits/names.json), then pivots (by the new names).
  const N = require('./names');
  const renamed = N.applyRig(withParts, N.read(path.dirname(ch.rig)));
  // Views cloned for more facing directions (edits/views.json).
  const V = require('./views');
  const named = V.applyRig(renamed, V.read(E, ch), warn);
  // Colours and outline widths (edits/paint.json), by the final names.
  const painted = paint ? require('./paint').apply(named, E.read(ch, 'paint'), warn) : named;
  return { ...E.applyPivots(painted, E.read(ch, 'pivots')), name: ch.name };
}

module.exports = { load, requireConfig, readRig, setupFor, DEFAULTS };
