// Behavior files (state machines of routines; see js/runtime/behavior.js for
// the format and the runner): where they are, what the project declares for
// them, validating them, and the module `rigkit build` writes for the app.
//
// Where: each character's <character folder>/behavior.json (its actors default
// to that character), and the project's own files for routines with several
// characters, listed in rigkit.config.js:
//
//   behavior: {
//     files: ['behavior/pair.json'],                   // project behaviors (several actors)
//     actions: {                                       // what the app can do, by name
//       run:  { actor: true, params: { x: 'number', speed: { type: 'number', default: 480, min: 0 } },
//               doc: 'run to x (px) on the current floor' },
//       sfx:  { params: { sound: { type: 'enum', values: ['boing', 'pop', 'squeak'], required: true } } },
//       say:  { actor: true, params: { text: 'string', ms: 'number' } },
//     },
//     events: { shake: 'the pointer was shaken', return: 'the user came back' },
//     vars: { cursorSeen: 'boolean' },                  // values the app sets (b.set) for conditions
//     out: 'src/content/behaviors.js',                  // optional: rigkit build writes every behavior here
//   }
//
// rigkit doesn't implement the actions: the app hands the runner a handler
// for each (rigkit.behavior(doc, {actions})). The studio's Behavior tab lists
// them in its pickers and checks their parameters; a parameter type is
// number, string, boolean, enum (values) or any.
'use strict';
const fs = require('fs');
const path = require('path');
const B = require('../runtime/behavior');

function spec(cfg) {
  const b = cfg.behavior || {};
  const actions = {};
  for (const [name, a] of Object.entries(b.actions || {})) {
    const params = {};
    for (const [k, p] of Object.entries((a && a.params) || {})) params[k] = typeof p === 'string' ? { type: p } : { type: 'any', ...p };
    actions[name] = { actor: !!(a && a.actor), params, doc: (a && a.doc) || '' };
  }
  const list = (x) => (Array.isArray(x) ? x : Object.keys(x || {}));
  const docs = (x) => (Array.isArray(x) ? {} : x || {});
  return {
    actions,
    events: b.events ? list(b.events) : null,
    eventDocs: docs(b.events),
    vars: list(b.vars),
    out: b.out ? path.resolve(cfg.root, b.out) : null,
  };
}

const stateNames = (setup) => (Array.isArray(setup.states) ? setup.states.map((s) => (typeof s === 'string' ? s : s.name)) : Object.keys(setup.states || {}));

// Every behavior file the project has, or may have: [{id, name, file, exists,
// project (several actors), actors (defaults)}].
function files(cfg) {
  const out = [];
  for (const ch of cfg.characters) {
    const f = path.join(path.dirname(ch.rig), 'behavior.json');
    out.push({ id: ch.name, name: ch.name, file: f, exists: fs.existsSync(f), project: false, actors: [ch.name] });
  }
  for (const rel of (cfg.behavior && cfg.behavior.files) || []) {
    const f = path.resolve(cfg.root, rel);
    const name = path.basename(f).replace(/\.json$/, '');
    out.push({ id: 'project:' + name, name, file: f, exists: fs.existsSync(f), project: true, actors: cfg.characters.map((c) => c.name) });
  }
  return out;
}

function read(entry) {
  const doc = JSON.parse(fs.readFileSync(entry.file, 'utf8'));
  if (!doc.actors) doc.actors = entry.actors.slice();
  return doc;
}

// Starting point for a character with none yet.
function blank(entry) {
  return { 'rigkit-behavior': 1, actors: entry.actors.slice(0, entry.project ? entry.actors.length : 1), start: 'idle', vars: {}, nodes: { idle: { priority: 0, steps: [] } }, edges: [] };
}

// The context validation needs: states per actor (with the studio's edits), the project's actions, events, vars.
function context(cfg, { setupFor } = require('./config')) {
  const s = spec(cfg);
  const states = {};
  for (const ch of cfg.characters) states[ch.name] = stateNames(setupFor(cfg, ch));
  return { states, actions: s.actions, events: s.events, vars: s.vars };
}

function validate(doc, ctx) {
  const r = B.validate(doc, ctx);
  for (const a of doc.actors || []) if (ctx.states && !ctx.states[a]) r.errors.unshift(`actors: no character "${a}" in rigkit.config.js`);
  return r;
}

// For rigkit check: [{name, file, errors, warnings}] of the files that exist.
function checkAll(cfg) {
  const ctx = context(cfg);
  const out = [];
  for (const e of files(cfg)) {
    if (!e.exists) { if (e.project) out.push({ name: e.name, file: e.file, errors: ['listed in behavior.files but missing'], warnings: [] }); continue; }
    let doc;
    try { doc = read(e); } catch (err) { out.push({ name: e.name, file: e.file, errors: [`not valid JSON: ${err.message}`], warnings: [] }); continue; }
    out.push({ name: e.name, file: e.file, ...validate(doc, ctx) });
  }
  return out;
}

// The module rigkit build writes (behavior.out): every behavior, for the app.
function moduleText(cfg) {
  const all = {};
  for (const e of files(cfg)) if (e.exists) { const d = read(e); const { layout, ...rest } = d; all[e.name] = stripPos(rest); }
  return `// Generated by rigkit build: the project's behaviors (rigkit-behavior files), for\n// rigkit.behavior(doc, {actions, actors}) from rigkit's runtime (behavior.js).\n(function (g) {\n  const rk = (g.rigkit = g.rigkit || {});\n  rk.behaviors = Object.assign(rk.behaviors || {}, ${JSON.stringify(all, null, 1)});\n  if (typeof module !== 'undefined' && module.exports) module.exports = rk.behaviors;\n})(typeof globalThis !== 'undefined' ? globalThis : window);\n`;
}
function stripPos(doc) {
  const nodes = {};
  for (const [k, n] of Object.entries(doc.nodes || {})) { const { pos, ...r } = n; nodes[k] = r; }
  return { ...doc, nodes };
}

module.exports = { spec, files, read, blank, context, validate, checkAll, moduleText, stateNames };
