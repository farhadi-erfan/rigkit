// Extra views cloned from existing ones (edits/views.json), for more facing
// directions without touching the draw script or the config:
//   { "downRight": { "from": "down", "prefix": "downRight_", "input": "facing",
//                    "at": 4, "mirrorAt": 5, "tracks": "reuse" } }
//
// The clone is the source view's tree with every part (and mask) renamed with
// the prefix, so names stay unique. The facing input gains the view at `at`
// (and mirrored at `mirrorAt`), after the project's own entries, so their
// indices don't change. tracks "reuse": every cloned part follows its original
// (one set of keys drives both views; edit the original). "copy": the states'
// keys are copied to the clone's parts (edits/poses.json) to edit on their own.
// Expression switches cover the cloned parts either way.
//
//   rigkit rig <char> view list | add <name> --from <view> [--prefix p] [--input facing]
//        [--at N] [--mirror [--mirror-at M]] [--tracks reuse|copy] | rm <name>
'use strict';

const NAME = /^[A-Za-z][\w-]*$/;

function read(E, ch) {
  const v = E.read(ch, 'views');
  return v && typeof v === 'object' && !Array.isArray(v) ? v : {};
}

// The rig with the cloned views added.
function applyRig(rig, entries, warn = () => {}) {
  const list = Object.entries(entries || {});
  if (!list.length || !rig.views) return rig;
  const views = { ...rig.views };
  for (const [name, e] of list) {
    if (views[name]) { warn(`edits/views.json: "${name}" is a view of the drawing now; its clone is skipped`); continue; }
    const src = views[e.from];
    if (!src) { warn(`edits/views.json: "${name}" clones "${e.from}", which isn't a view`); continue; }
    const pre = e.prefix || `${name}_`;
    const reuse = (e.tracks || 'reuse') === 'reuse';
    const copy = (n) => {
      if (n.kind !== 'part') { const c = { ...n }; if (c.maskName) c.maskName = pre + c.maskName; return c; }
      const c = { ...n, name: pre + n.name, children: (n.children || []).map(copy) };
      if (n.clipBy) c.clipBy = pre + n.clipBy;
      if (reuse) c.follows = n.follows || n.name;
      else if (n.follows) c.follows = pre + n.follows;
      return c;
    };
    views[name] = copy(src);
  }
  return { ...rig, views };
}

// The setup with the views on their input, and expression switches covering
// the cloned parts (states.js skips names a rig doesn't have).
function applySetup(setup, entries, warn = () => {}) {
  const list = Object.entries(entries || {});
  if (!list.length) return setup;
  const base = setup.inputs;
  const inputs = (o) => {
    const defs = { ...(typeof base === 'function' ? base(o) : base || {}) };
    for (const [name, e] of list) {
      if (!e.input) continue;
      const d = defs[e.input];
      if (!d || !d.views) { warn(`edits/views.json: "${name}" goes on input "${e.input}", which doesn't pick views`); continue; }
      const vs = d.views.slice();
      const put = (i, v) => { if (vs[i] && (vs[i].view !== v.view || !!vs[i].mirror !== !!v.mirror)) { warn(`edits/views.json: ${e.input} ${i} is ${vs[i].view} already; "${name}" isn't put there`); return; } vs[i] = v; };
      put(e.at, { view: name });
      if (e.mirrorAt != null) put(e.mirrorAt, { view: name, mirror: true });
      // A gap (an index nobody fills) shows the first view.
      for (let i = 0; i < vs.length; i++) if (!vs[i]) vs[i] = { ...d.views[0] };
      defs[e.input] = { ...d, views: vs };
    }
    return defs;
  };
  const switches = {};
  for (const [g, sw] of Object.entries(setup.switches || {})) {
    const options = {};
    for (const [o, parts] of Object.entries(sw.options || {})) options[o] = [...parts, ...list.flatMap(([n, e]) => parts.map((p) => (e.prefix || `${n}_`) + p))];
    switches[g] = { ...sw, options };
  }
  return { ...setup, inputs, switches };
}

// Validate and make an entry. rig: the rig as read now; setup: as now.
function plan(rig, setup, entries, name, { from, prefix, input, at, mirror, mirrorAt, tracks = 'reuse', options } = {}) {
  if (!NAME.test(name || '')) throw new Error('view add <name>: letters, digits, - and _');
  if (rig.views[name] || entries[name]) throw new Error(`${rig.name} has a view "${name}" already`);
  if (!rig.views[from]) throw new Error(`--from: ${rig.name} has no view "${from}" (${Object.keys(rig.views).join(', ')})`);
  if (!['reuse', 'copy'].includes(tracks)) throw new Error('--tracks reuse (follow the original) or copy (keys to edit apart)');
  const pre = prefix || `${name}_`;
  if (!/^[A-Za-z][\w-]*$/.test(pre)) throw new Error('--prefix: letters, digits, - and _');
  const { partsOf } = require('./states');
  const have = partsOf(rig);
  const clash = [];
  const walk = (n) => { if (n.kind === 'part') { if (have[pre + n.name]) clash.push(pre + n.name); (n.children || []).forEach(walk); } };
  walk(rig.views[from]);
  if (clash.length) throw new Error(`--prefix ${pre}: ${clash.slice(0, 3).join(', ')} ${clash.length > 1 ? 'are parts' : 'is a part'} already; pick another prefix`);
  const e = { from, prefix: pre, tracks };
  if (input) {
    const defs = (typeof setup.inputs === 'function' ? setup.inputs(options) : setup.inputs) || {};
    const d = defs[input];
    if (!d || !d.views) throw new Error(`--input ${input}: ${rig.name} has no input that picks views${Object.entries(defs).filter(([, x]) => x.views).map(([k]) => ` (${k} does)`).join('')}`);
    const n = d.views.length;
    e.input = input;
    e.at = at != null ? at : n;
    if (!Number.isInteger(e.at) || e.at < 0) throw new Error('--at: a whole number');
    if (e.at < n) throw new Error(`--at ${e.at}: ${input} ${e.at} is ${d.views[e.at].view}${d.views[e.at].mirror ? ' mirrored' : ''}; new views go from ${n} on, so the existing ones keep their numbers`);
    if (mirror || mirrorAt != null) {
      e.mirrorAt = mirrorAt != null ? mirrorAt : e.at + 1;
      if (!Number.isInteger(e.mirrorAt) || e.mirrorAt < n || e.mirrorAt === e.at) throw new Error(`--mirror-at: ${n} or more, not ${e.at}`);
    }
  } else if (mirror || at != null) throw new Error('--at and --mirror put the view on an input: add --input facing');
  return e;
}

module.exports = { read, applyRig, applySetup, plan };
