// Part renames from the studio (Parts → Layers), kept as edits so draw.py
// doesn't have to change:
//
//   <character folder>/edits/names.json    { "sHead": "head", "earL": "earFar" }
//
// Keys are draw.py's part names, values the names everything else uses: the
// build (the rig's parts, the SVG classes, the Rive bones), the studio's other
// edits (pivots, poses, inputs, expressions are rewritten on a rename), and
// the project's poses, switches and inputs from presets or the config, which
// still name draw.py's parts: those are translated on the way in, so a preset
// follows a rename. Parts made in the studio (split off or added, in
// edits/parts.json) are renamed in place instead: their entry and their
// edits/parts/<name>.svg take the new name.
//
// What can't follow: code outside rigkit that names a part (an app's CSS
// `.p-<name>`, Rive bone lookups, a config's own code); rename() warns when
// rigkit.config.js mentions the old name.
'use strict';
const fs = require('fs');
const path = require('path');

const fileOf = (charDir) => path.join(charDir, 'edits', 'names.json');
const VALID = /^[A-Za-z][\w-]{0,40}$/;

function read(charDir) {
  const f = fileOf(charDir);
  if (!fs.existsSync(f)) return {};
  return JSON.parse(fs.readFileSync(f, 'utf8'));
}
function write(charDir, map) {
  const f = fileOf(charDir);
  if (!Object.keys(map).length) { fs.rmSync(f, { force: true }); return null; }
  fs.mkdirSync(path.dirname(f), { recursive: true });
  fs.writeFileSync(f, JSON.stringify(map, null, 2) + '\n');
  return f;
}
const inverse = (map) => Object.fromEntries(Object.entries(map).map(([a, b]) => [b, a]));

// The rig with its parts renamed (a copy if anything changes).
function applyRig(rig, map) {
  if (!map || !Object.keys(map).length) return rig;
  const out = JSON.parse(JSON.stringify(rig));
  const walk = (n) => { if (n.kind !== 'part') return; if (map[n.name]) n.name = map[n.name]; if (n.follows && map[n.follows]) n.follows = map[n.follows]; n.children.forEach(walk); };
  Object.values(out.views).forEach(walk);
  if (out.groups) for (const g of Object.values(out.groups)) for (const [o, ps] of Object.entries(g)) g[o] = ps.map((p) => map[p] || p);
  return out;
}

// A pose {part: channels} with draw.py's names translated.
const renameKeys = (o, map) => (o && typeof o === 'object' ? Object.fromEntries(Object.entries(o).map(([k, v]) => [map[k] || k, v])) : o);
const call = (v, opts) => (typeof v === 'function' ? v(opts) : v);

// The animation setup (before the studio's edits) with draw.py's part names
// translated: pose tables, switch options, input poses.
function translateSetup(setup, map) {
  if (!map || !Object.keys(map).length) return setup;
  const s = { ...setup };
  if (setup.poses) {
    const poses = setup.poses;
    s.poses = (opts) => {
      const t = call(poses, opts);
      const out = {};
      for (const [st, e] of Object.entries(t || {})) out[st] = e && e.parts ? { ...e, parts: renameKeys(e.parts, map) } : e;
      return out;
    };
  }
  if (setup.switches) {
    s.switches = {};
    for (const [g, d] of Object.entries(setup.switches)) s.switches[g] = { ...d, options: Object.fromEntries(Object.entries(d.options || {}).map(([o, ps]) => [o, ps.map((p) => map[p] || p)])) };
  }
  if (setup.inputs) {
    const inputs = setup.inputs;
    s.inputs = (opts) => {
      const t = call(inputs, opts);
      const out = {};
      for (const [k, d] of Object.entries(t || {})) {
        const x = { ...d };
        if (d.blend && d.blend.poses) x.blend = { ...d.blend, poses: d.blend.poses.map((p) => renameKeys(p, map)) };
        if (d.toggle && d.toggle.on) x.toggle = { ...d.toggle, on: renameKeys(d.toggle.on, map) };
        out[k] = x;
      }
      return out;
    };
  }
  return s;
}

// The studio's edits that name parts by their final names, rewritten from one name to another.
function rewriteEdits(ch, from, to, cfgFile = null) {
  const E = require('./edits');
  const changed = [];
  const piv = E.read(ch, 'pivots');
  if (piv[from]) { piv[to] = piv[from]; delete piv[from]; E.write(ch, 'pivots', piv); changed.push('pivots.json'); }
  const poses = E.read(ch, 'poses');
  let pc = false;
  for (const e of Object.values(poses)) if (e.parts && e.parts[from]) { e.parts = renameKeys(e.parts, { [from]: to }); pc = true; }
  if (pc) { E.write(ch, 'poses', poses); changed.push('poses.json'); }
  const inputs = E.read(ch, 'inputs');
  let ic = false;
  for (const d of Object.values(inputs)) {
    if (d.blend && d.blend.poses && d.blend.poses.some((p) => p && p[from])) { d.blend.poses = d.blend.poses.map((p) => renameKeys(p, { [from]: to })); ic = true; }
    if (d.toggle && d.toggle.on && d.toggle.on[from]) { d.toggle.on = renameKeys(d.toggle.on, { [from]: to }); ic = true; }
  }
  if (ic) { E.write(ch, 'inputs', inputs); changed.push('inputs.json'); }
  const ex = E.read(ch, 'expressions');
  let ec = false;
  for (const g of Object.values(ex)) for (const [o, ps] of Object.entries(g.options || {})) if (ps.includes(from)) { g.options[o] = ps.map((p) => (p === from ? to : p)); ec = true; }
  if (ec) { E.write(ch, 'expressions', ex); changed.push('expressions.json'); }
  const lab = E.read(ch, 'labels');
  if (lab[from]) { lab[to] = lab[from]; delete lab[from]; E.write(ch, 'labels', lab); changed.push('labels.json'); }
  // Limb choices for motion capture: {view: {part: role}}.
  const lf = path.join(path.dirname(ch.rig), 'edits', 'limbs.json');
  try {
    const lm = JSON.parse(fs.readFileSync(lf, 'utf8')); let lc = false;
    for (const v of Object.values(lm || {})) if (v && typeof v === 'object' && v[from] !== undefined) { v[to] = v[from]; delete v[from]; lc = true; }
    if (lc) { fs.writeFileSync(lf, JSON.stringify(lm, null, 2) + '\n'); changed.push('limbs.json'); }
  } catch (e) { /* none */ }
  // The project's eye settings for this character.
  try {
    const P = require('./project'), pf = cfgFile && P.read(cfgFile), c = pf && pf.characters && pf.characters[ch.name];
    if (c && Array.isArray(c.eyes)) {
      let ec2 = false;
      for (const e of c.eyes) for (const k of ['near', 'far', 'occluder']) if (e[k] === from) { e[k] = to; ec2 = true; }
      if (ec2) { P.write(cfgFile, pf); changed.push('project settings'); }
    }
  } catch (e) { /* no settings */ }
  // Paint is keyed by part runs: <part>, <part>-2, ...
  const pa = E.read(ch, 'paint');
  if (pa.paths) {
    let pc = false;
    for (const k of Object.keys(pa.paths)) {
      const m = k.match(/^(.*?)(-\d+)?$/);
      if (m[1] === from) { pa.paths[to + (m[2] || '')] = pa.paths[k]; delete pa.paths[k]; pc = true; }
    }
    if (pc) { E.write(ch, 'paint', pa); changed.push('paint.json'); }
  }
  return changed;
}

// Every part's final name in this character: [{name, orig, studio}] (orig: draw.py's name).
function partsOf(ch) {
  const PE = require('./partedits');
  const charDir = path.dirname(ch.rig);
  const raw = JSON.parse(fs.readFileSync(ch.rig, 'utf8'));
  const withParts = PE.apply(raw, charDir, () => {});
  const map = read(charDir);
  const pe = PE.read(charDir);
  const out = [];
  const walk = (n) => { if (n.kind !== 'part') return; out.push({ name: map[n.name] || n.name, orig: n.name, studio: !!(pe.parts[n.name] && (pe.parts[n.name].split || pe.parts[n.name].add)) }); n.children.forEach(walk); };
  Object.values(withParts.views).forEach(walk);
  return { parts: out, views: Object.keys(raw.views), map, pe };
}

// Rename a part (by its final name). -> {from, to, changed: [files], warnings: [..]}
function rename(cfg, ch, from, to) {
  const PE = require('./partedits');
  const charDir = path.dirname(ch.rig);
  to = String(to || '').trim();
  if (!VALID.test(to)) throw new Error(`"${to}" isn't a valid part name: a letter, then letters, digits, - or _ (up to 41)`);
  const { parts, views, map, pe } = partsOf(ch);
  const p = parts.find((x) => x.name === from);
  if (!p) throw new Error(`${ch.name} has no part "${from}"`);
  if (to === from) return { from, to, changed: [], warnings: [] };
  if (parts.some((x) => x.name === to) || views.includes(to) || views.some((v) => `${v}Flip` === to)) throw new Error(`"${to}" is taken (another part or a view)`);
  const files = [];
  if (p.studio) {
    // A part made in the studio: rename its entry and its shapes file.
    const e = pe.parts[p.orig];
    delete pe.parts[p.orig];
    pe.parts[to] = e;
    for (const x of Object.values(pe.parts)) {
      if (x.split === p.orig) x.split = to;
      if (x.add && x.add.parent === from) x.add.parent = to;
      if (x.add && x.add.after === from) x.add.after = to;
    }
    if (pe.order) pe.order = pe.order.map((n) => (n.split('|').pop() === p.orig ? n.replace(/[^|]+$/, to) : n));
    PE.renameIn(pe, from, to);
    const a = PE.svgOf(charDir, p.orig), b = PE.svgOf(charDir, to);
    if (fs.existsSync(a)) fs.renameSync(a, b);
    PE.write(charDir, pe);
    files.push('parts.json');
  } else {
    if (to === p.orig) delete map[p.orig]; else map[p.orig] = to;
    write(charDir, map);
    files.push('names.json');
    // Parts added in the studio under this part keep finding it.
    let touched = PE.renameIn(pe, from, to);
    for (const x of Object.values(pe.parts)) {
      if (x.add && x.add.parent === from) { x.add.parent = to; touched = true; }
      if (x.add && x.add.after === from) { x.add.after = to; touched = true; }
    }
    if (touched) { PE.write(charDir, pe); files.push('parts.json'); }
  }
  files.push(...rewriteEdits(ch, from, to, path.join(cfg.root, 'rigkit.config.js')));
  // What can't follow: the config naming the old name in its own code, a behavior file naming it.
  const warnings = [];
  const old = p.orig;
  try {
    const cfgText = fs.readFileSync(path.join(cfg.root, 'rigkit.config.js'), 'utf8');
    if (new RegExp(`['"\`]${old}['"\`]`).test(cfgText)) warnings.push(`rigkit.config.js names "${old}" in its own code; poses, switches and inputs from it follow the rename, anything else (options it reads, its own logic) still uses "${old}"`);
  } catch (e) { /* no config text */ }
  warnings.push(`code outside rigkit that uses the old name (an app's CSS .p-${from}, Rive bone lookups) won't follow`);
  return { from, to, changed: [...new Set(files)], warnings };
}

// For rigkit check: problems with edits/names.json.
function check(ch) {
  const charDir = path.dirname(ch.rig);
  let map;
  try { map = read(charDir); } catch (e) { return [`edits/names.json is not valid JSON: ${e.message}`]; }
  if (!Object.keys(map).length) return [];
  const PE = require('./partedits');
  const raw = JSON.parse(fs.readFileSync(ch.rig, 'utf8'));
  const withParts = PE.apply(raw, charDir, () => {});
  const names = [];
  const walk = (n) => { if (n.kind !== 'part') return; names.push(n.name); n.children.forEach(walk); };
  Object.values(withParts.views).forEach(walk);
  const views = Object.keys(raw.views);
  const out = [];
  const finals = names.map((n) => map[n] || n);
  for (const [a, b] of Object.entries(map)) {
    if (!names.includes(a)) out.push(`edits/names.json: "${a}" isn't a part of ${ch.name} any more (draw.py changed?)`);
    if (!VALID.test(String(b))) out.push(`edits/names.json: "${b}" isn't a valid part name`);
    if (finals.filter((n) => n === b).length > 1) out.push(`edits/names.json: "${b}" is used by two parts`);
    if (views.includes(b) || views.some((v) => `${v}Flip` === b)) out.push(`edits/names.json: "${b}" is a view's name`);
  }
  return out;
}

module.exports = { read, write, applyRig, translateSetup, rewriteEdits, rename, check, partsOf, inverse, VALID };
