// A new character in an existing project: rigkit's starter draw.py in
// characters/<name>/, the entry added to rigkit.config.js, and its first rig
// and parts drawn, so the studio can open it straight away. Used by
// `rigkit init`, the studio's New character and the rigkit_new_character tool.
'use strict';
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const KIT = path.join(__dirname, '..', '..');
const NAME = /^[a-z][a-z0-9-]{0,40}$/;

// characters/<name>/draw.py from the starter (side-on biped, or top-down).
function writeStarter(root, name, { topdown = false, dir = null, views = null } = {}) {
  // The project's views (rigkit.project.json "views.drawn", or its perspective).
  views = views || require('./project').viewsOfRoot(root);
  if (views.some((v) => require('./viewkinds').TOPDOWN.includes(v.kind))) topdown = true;
  if (!NAME.test(name)) throw new Error('name it with lowercase letters, digits and -, starting with a letter');
  const charDir = dir || path.join(root, 'characters', name);
  if (fs.existsSync(path.join(charDir, 'draw.py'))) throw new Error(`${path.relative(root, charDir).split(path.sep).join('/')}/draw.py already exists`);
  fs.mkdirSync(charDir, { recursive: true });
  // From the real folder: a path through a symlink (macOS /var) climbs wrong.
  const kitRel = path.relative(fs.realpathSync(charDir), fs.realpathSync(path.join(KIT, 'python'))).split(path.sep).join('/');
  const starter = fs.readFileSync(path.join(KIT, 'templates', topdown ? 'topdown.py' : 'draw.py'), 'utf8').replace(/__NAME__/g, name).replace(/__KIT_PYTHON__/g, kitRel)
    .replace(/__VIEWS__/g, `[${(views || [{ name: 'front', kind: 'front' }, { name: 'side', kind: 'side' }]).map((v) => `(${JSON.stringify(v.name)}, ${JSON.stringify(v.kind)})`).join(', ')}]`);
  fs.writeFileSync(path.join(charDir, 'draw.py'), starter);
  return charDir;
}

// How the config requires a preset: 'rigkit/presets/x' when rigkit is
// installed in the project, else a path to it.
function presetRef(root, preset) {
  const abs = path.join(KIT, 'js', 'presets', preset);
  if (path.relative(path.join(root, 'node_modules', 'rigkit'), KIT) === '') return `rigkit/presets/${preset}`;
  const rel = path.relative(root, abs).split(path.sep).join('/');
  return rel.startsWith('../../..') ? abs : rel.startsWith('.') ? rel : './' + rel;
}

// The config line for it, at the end of `characters: [...]`. A config that
// lists names ('a', 'b') gets the name; one that lists objects gets
// { rig: ... }. Returns false when there's no such list to add to.
// extra: data fields to add to the entry (artboard, options), from a package.
function addToConfig(cfgFile, name, { topdown = false, extra = null } = {}) {
  const src = fs.readFileSync(cfgFile, 'utf8');
  const m = src.match(/characters\s*:\s*\[(\s*)/);
  if (!m) return false;
  const open = m.index + m[0].length - m[1].length - 1;
  // The matching ], past nested brackets, strings and comments.
  let depth = 0, end = -1;
  for (let k = open; k < src.length && end < 0; k++) {
    const c = src[k];
    if (c === '/' && src[k + 1] === '/') { k = src.indexOf('\n', k); if (k < 0) break; continue; }
    if (c === '/' && src[k + 1] === '*') { k = src.indexOf('*/', k) + 1; continue; }
    if (c === "'" || c === '"' || c === '`') { for (k++; k < src.length && src[k] !== c; k++) if (src[k] === '\\') k++; continue; }
    if ('[{('.includes(c)) depth++;
    else if (']})'.includes(c) && --depth === 0) end = k;
  }
  if (end < 0) return false;
  const body = src.slice(open + 1, end);
  const last = body.replace(/\s+$/, '');
  const names = /^\s*['"]/.test(body) || (!last.trim() && false);
  const multi = m[1].includes('\n');
  const indent = multi ? m[1].slice(m[1].lastIndexOf('\n') + 1) : '';
  const more = Object.entries(extra || {}).filter(([, v]) => v !== undefined && v !== null && !(typeof v === 'object' && !Object.keys(v).length)).map(([k, v]) => `, ${k}: ${JSON.stringify(v)}`).join('');
  const item = names ? `'${name}'` : `{ rig: 'characters/${name}/${name}.rig.json'${topdown ? `, ...require(${JSON.stringify(presetRef(path.dirname(cfgFile), 'topdown'))})` : ''}${more} }`;
  const sep = !last.trim() ? (multi ? '\n' + indent + '  ' : '') : last.endsWith(',') ? (multi ? '\n' + indent : ' ') : (multi ? ',\n' + indent : ', ');
  const tail = src.slice(open + 1 + last.length, end);
  const out = src.slice(0, open + 1) + last + sep + item + (multi && (!last.trim() || last.endsWith(',')) ? ',' : '') + tail + src.slice(end);
  fs.writeFileSync(cfgFile, out);
  return true;
}

// Where a character's files are: always from the loaded config, never a
// name rigkit makes up. dir: the folder of the config's rig. drawn: what its
// draw.py writes (rigkit's Python Character(name) writes <name>.rig.json
// beside itself). When rig and drawn differ, the project makes its rigs from
// the drawing its own way: its build step (rigkit.project.json "make").
function where(cfgFile, name) {
  try { delete require.cache[require.resolve(cfgFile)]; } catch (e) { /* not loaded */ }
  const ch = require('./config').load(cfgFile).characters.find((c) => c.name === name);
  if (!ch) return null;
  const dir = path.dirname(ch.rig);
  return { ch, dir, rig: ch.rig, drawn: path.join(dir, `${name}.rig.json`), py: path.join(dir, 'draw.py') };
}

// Run a draw.py (the rig, then the parts) from the project folder.
function draw(root, py) {
  const log = [];
  for (const flags of [[], ['--parts']]) {
    const r = spawnSync('python3', [py, ...flags], { cwd: root, encoding: 'utf8' });
    log.push((r.stdout || '') + (r.stderr || ''));
    if (r.status !== 0) throw new Error(`draw.py failed: ${(r.stderr || r.error || '').toString().slice(-400)}`);
  }
  return log.join('').trim();
}

// After drawing: the project's own build step, if it has one, then what's
// still missing, said plainly. -> {log, notes}
function finish(cfgFile, name) {
  const P = require('./project');
  const m = P.runMake(cfgFile, name);
  const w = where(cfgFile, name), notes = [];
  if (m.ran && !m.ok) notes.push(`The project's build step failed: ${m.log.slice(-300)}`);
  if (w && !fs.existsSync(w.rig)) notes.push(P.rigNote(cfgFile, w));
  return { log: m.log, notes };
}

// A character in the config that has no drawing yet (imported for another
// setup, or added by hand): rigkit's starter for this project's setup, in the
// folder the config names, drawn, then the project's build step.
function start(cfgFile, name, { topdown } = {}) {
  const root = path.dirname(cfgFile);
  const w = where(cfgFile, name);
  if (!w) throw new Error(`there's no character called ${name}`);
  if (topdown == null) topdown = require('./project').setupOfProject(cfgFile) === 'topdown';
  // What's there now is kept as a version first, so the starter can be undone.
  try { require('./versions').save(root, w.ch, { note: 'before Start a drawing', by: 'rigkit', auto: true }); } catch (e) { /* nothing drawn yet */ }
  writeStarter(root, name, { topdown, dir: w.dir });
  const log = draw(root, w.py);
  diagonals(cfgFile, name, require('./project').viewsOfRoot(root)); // the 8-direction or isometric copies, before finish builds it
  const f = finish(cfgFile, name);
  return { name, dir: path.relative(root, w.dir).split(path.sep).join('/'), log: [log, f.log].filter(Boolean).join('\n'), notes: f.notes };
}

// The whole thing: the config entry first (so the project's own naming
// decides where the files go), then the starter there. -> { name, dir, added, log, notes }
function create(cfgFile, { name, topdown = false } = {}) {
  name = String(name || '').toLowerCase();
  if (!NAME.test(name)) throw new Error('name it with lowercase letters, digits and -, starting with a letter');
  const root = path.dirname(cfgFile);
  try { delete require.cache[require.resolve(cfgFile)]; } catch (e) { /* not loaded */ }
  const cfg = require('./config').load(cfgFile);
  if (cfg.characters.some((c) => c.name === name)) throw new Error(`there's a character called ${name} already`);
  const before = fs.readFileSync(cfgFile, 'utf8');
  const views = require('./project').viewsOf(cfgFile);
  if (views.some((v) => require('./viewkinds').TOPDOWN.includes(v.kind))) topdown = true; // a top-down project's views
  const added = addToConfig(cfgFile, name, { topdown });
  let w = null;
  try {
    w = added ? where(cfgFile, name) : null;
    const dir = w ? w.dir : path.join(root, 'characters', name);
    writeStarter(root, name, { topdown, dir });
    const log = draw(root, path.join(dir, 'draw.py'));
    if (added) diagonals(cfgFile, name, views); // before finish builds it
    const f = added ? finish(cfgFile, name) : { log: '', notes: [] };
    return { name, dir: path.relative(root, dir).split(path.sep).join('/'), added, log: [log, f.log].filter(Boolean).join('\n'), ...(f.notes.length ? { notes: f.notes } : {}) };
  } catch (e) {
    fs.writeFileSync(cfgFile, before); // nothing half-added
    throw e;
  }
}

// A top-down project's diagonal views (downRight, upRight): clones of down and
// up on the facing input, mirrored for the left (edits/views.json), to redraw
// from their references. The template draws down, up and side.
function diagonals(cfgFile, name, views) {
  const VK = require('./viewkinds');
  const want = views.filter((v) => VK.CLONE_FROM[v.kind]);
  if (!want.length) return;
  try { delete require.cache[require.resolve(cfgFile)]; } catch (e) { /* not loaded */ }
  const C = require('./config'), V = require('./views');
  const cfg = C.load(cfgFile), ch = cfg.characters.find((c) => c.name === name);
  if (!ch) return;
  const entries = {};
  for (const v of want) {
    const rig = V.applyRig(C.readRig(ch, { edits: false }), entries);
    if (rig.views[v.name]) continue;
    const setup = V.applySetup(C.setupFor(cfg, ch), entries);
    const input = Object.entries((typeof setup.inputs === 'function' ? setup.inputs(ch.options || {}) : setup.inputs) || {}).find(([, d]) => d && d.views);
    // The view it copies: the one of the kind it's copied from (down for a diagonal facing us), whatever it's called.
    const kinds = Object.fromEntries(views.map((x) => [x.name, x.kind]));
    const from = Object.keys(rig.views).find((x) => VK.kindOf(x, kinds) === VK.CLONE_FROM[v.kind]) || VK.CLONE_FROM[v.kind];
    entries[v.name] = V.plan(rig, setup, entries, v.name, { from, input: input ? input[0] : undefined, mirror: !!input, options: ch.options || {} });
  }
  const f = path.join(path.dirname(ch.rig), 'edits', 'views.json');
  fs.mkdirSync(path.dirname(f), { recursive: true });
  fs.writeFileSync(f, JSON.stringify(entries, null, 2) + '\n');
}

module.exports = { diagonals, writeStarter, addToConfig, create, start, where, draw, finish, NAME };
