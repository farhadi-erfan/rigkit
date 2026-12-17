// Character versions: snapshots of one character's own work (draw.py, its rig,
// parts, studio edits, poses, behavior; not its Generate gallery), to list,
// compare side by side and restore. They live in .rigkit/versions/<name>/<id>/
// and work with or without git; in a git project, the commits that touched the
// character's folder are listed as versions too ("git:<sha>").
//   rigkit versions <char> [list] | save [note] | compare <a> [b] [--state s --view v --frame n]
//                         | restore <id> | note <id> <text> | rm <id>
// Saved automatically before an agent's first edit in a task, before an import
// or "Start a drawing" over existing work, and before a restore, so every
// change can be undone. Old automatic ones are thinned (the newest AUTO_KEEP
// stay); ones saved by hand stay until deleted.
'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { spawnSync } = require('child_process');

const AUTO_KEEP = 40;
// What a version holds: the character's folder minus its gallery and previews.
const SKIP = (rel) => /^source\//.test(rel) || /(^|\/)(__pycache__|\.DS_Store)(\/|$)/.test(rel) || /^preview-[\w-]+\.png$/.test(rel);

const charDir = (ch) => path.dirname(ch.rig);
const store = (root, name) => path.join(root, '.rigkit', 'versions', name);
const hash = (buf) => crypto.createHash('sha1').update(buf).digest('hex').slice(0, 12);

function walk(dir, base = dir, out = []) {
  if (!fs.existsSync(dir)) return out;
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const abs = path.join(dir, e.name), rel = path.relative(base, abs).split(path.sep).join('/');
    if (SKIP(rel)) continue;
    if (e.isDirectory()) walk(abs, base, out); else if (e.isFile()) out.push(rel);
  }
  return out;
}

// {rel: hash} of the character's files now.
function filesNow(ch) {
  const dir = charDir(ch), out = {};
  for (const f of walk(dir)) out[f] = hash(fs.readFileSync(path.join(dir, f)));
  return out;
}

function readMeta(root, name, id) {
  try { return JSON.parse(fs.readFileSync(path.join(store(root, name), id, 'version.json'), 'utf8')); } catch (e) { return null; }
}

function own(root, name) {
  const d = store(root, name);
  if (!fs.existsSync(d)) return [];
  return fs.readdirSync(d).map((id) => readMeta(root, name, id)).filter(Boolean).sort((a, b) => (a.at < b.at ? 1 : -1));
}

// The commits that touched the character's folder, newest first.
function gitVersions(ch, limit = 30) {
  const dir = charDir(ch);
  const top = spawnSync('git', ['-C', dir, 'rev-parse', '--show-toplevel'], { encoding: 'utf8' });
  if (top.status !== 0) return [];
  const r = spawnSync('git', ['-C', dir, 'log', `-${limit}`, '--format=%H%x09%aI%x09%an%x09%s', '--', '.'], { encoding: 'utf8' });
  if (r.status !== 0) return [];
  return r.stdout.trim().split('\n').filter(Boolean).map((l) => { const [sha, at, by, note] = l.split('\t'); return { id: `git:${sha.slice(0, 10)}`, sha, at, by, note, git: true }; });
}

// Every version, newest first: rigkit's own and (optionally) git's.
function list(root, ch, { git = true } = {}) {
  const mine = own(root, ch.name), now = filesNow(ch);
  const same = (v) => v.files && Object.keys(v.files).length === Object.keys(now).length && Object.entries(now).every(([f, h]) => v.files[f] === h);
  return [...mine.map((v) => ({ ...v, current: same(v) })), ...(git ? gitVersions(ch) : [])].sort((a, b) => (a.at < b.at ? 1 : -1));
}

function newId() {
  const t = new Date(), p = (n) => String(n).padStart(2, '0');
  return `${t.getFullYear()}${p(t.getMonth() + 1)}${p(t.getDate())}-${p(t.getHours())}${p(t.getMinutes())}${p(t.getSeconds())}-${crypto.randomBytes(2).toString('hex')}`;
}

// Save the character as it is now. An automatic save is skipped when nothing
// changed since the newest version. -> the version's meta (or the existing one).
function save(root, ch, { note = '', by = 'you', auto = false } = {}) {
  const files = filesNow(ch);
  if (!Object.keys(files).length) return null;
  const latest = own(root, ch.name)[0];
  if (latest && Object.keys(latest.files).length === Object.keys(files).length && Object.entries(files).every(([f, h]) => latest.files[f] === h)) {
    if (!auto && note && !latest.auto) return latest; // already saved as-is
    if (auto) return latest;
  }
  const id = newId(), dir = path.join(store(root, ch.name), id), src = charDir(ch);
  for (const f of Object.keys(files)) {
    const to = path.join(dir, 'files', f);
    fs.mkdirSync(path.dirname(to), { recursive: true });
    fs.copyFileSync(path.join(src, f), to);
  }
  const meta = { id, name: ch.name, at: new Date().toISOString(), by, note: String(note || ''), auto: !!auto, files };
  fs.writeFileSync(path.join(dir, 'version.json'), JSON.stringify(meta, null, 2));
  thin(root, ch.name);
  return meta;
}

function thin(root, name) {
  const autos = own(root, name).filter((v) => v.auto);
  for (const v of autos.slice(AUTO_KEEP)) fs.rmSync(path.join(store(root, name), v.id), { recursive: true, force: true });
}

// A version's files as {rel: Buffer}.
function filesOf(root, ch, id) {
  if (id === 'now') { const dir = charDir(ch), out = {}; for (const f of walk(dir)) out[f] = fs.readFileSync(path.join(dir, f)); return out; }
  if (String(id).startsWith('git:')) {
    const dir = charDir(ch), sha = String(id).slice(4);
    const top = spawnSync('git', ['-C', dir, 'rev-parse', '--show-toplevel'], { encoding: 'utf8' }).stdout.trim();
    const rel = path.relative(top, fs.realpathSync(dir)).split(path.sep).join('/');
    const ls = spawnSync('git', ['-C', top, 'ls-tree', '-r', '--name-only', sha, '--', rel], { encoding: 'utf8' });
    if (ls.status !== 0) throw new Error(`no commit ${sha} (${(ls.stderr || '').trim()})`);
    const out = {};
    for (const p of ls.stdout.trim().split('\n').filter(Boolean)) {
      const r = path.posix.relative(rel, p);
      if (SKIP(r)) continue;
      out[r] = spawnSync('git', ['-C', top, 'show', `${sha}:${p}`], { maxBuffer: 1 << 28 }).stdout;
    }
    return out;
  }
  const meta = readMeta(root, ch.name, id);
  if (!meta) throw new Error(`${ch.name} has no version "${id}" (rigkit versions ${ch.name} list)`);
  const out = {}, base = path.join(store(root, ch.name), id, 'files');
  for (const f of Object.keys(meta.files)) out[f] = fs.readFileSync(path.join(base, f));
  return out;
}

// Which files differ between two versions, and, for the parts layout, which parts.
function diff(root, ch, a, b = 'now') {
  const A = filesOf(root, ch, a), B = filesOf(root, ch, b);
  const added = [], removed = [], changed = [];
  for (const f of Object.keys(B)) if (!(f in A)) added.push(f); else if (!A[f].equals(B[f])) changed.push(f);
  for (const f of Object.keys(A)) if (!(f in B)) removed.push(f);
  // Parts: an edited shape file (edits/parts/<name>.svg) or an entry of edits/parts.json.
  const parts = new Set();
  for (const f of [...added, ...removed, ...changed]) { const m = f.match(/^edits\/parts\/(.+)\.svg$/); if (m) parts.add(m[1]); }
  // Per-part entries of the layout and paint files (a missing file counts as empty).
  for (const f of ['edits/parts.json', 'edits/paint.json', 'edits/pivots.json']) {
    if (![...added, ...removed, ...changed].includes(f)) continue;
    try {
      // parts.json keeps its parts under "parts", paint.json under "paths"; pivots are flat.
      const inner = (j) => (j && typeof j === 'object' ? (j.parts && typeof j.parts === 'object' ? j.parts : j.paths && typeof j.paths === 'object' ? j.paths : j) : {});
      const pa = inner(A[f] ? JSON.parse(A[f]) : {}), pb = inner(B[f] ? JSON.parse(B[f]) : {});
      for (const k of new Set([...Object.keys(pa), ...Object.keys(pb)])) if (!/^rigkit/.test(k) && JSON.stringify(pa[k]) !== JSON.stringify(pb[k])) parts.add(k);
    } catch (e) { /* not JSON */ }
  }
  return { a, b, added, removed, changed, parts: [...parts].sort() };
}

// Put a version's files in a folder: the character's own (restore) or a scratch one (compare).
function writeTo(dir, files) {
  for (const [f, data] of Object.entries(files)) { const to = path.join(dir, f); fs.mkdirSync(path.dirname(to), { recursive: true }); fs.writeFileSync(to, data); }
}

// Restore a version: saves the current state first, so a restore can be undone.
function restore(root, ch, id, { by = 'you' } = {}) {
  const files = filesOf(root, ch, id);
  if (!Object.keys(files).length) throw new Error(`version ${id} holds no files for ${ch.name}`);
  const before = save(root, ch, { note: `before restoring ${id}`, by, auto: true });
  const dir = charDir(ch);
  for (const f of walk(dir)) if (!(f in files)) fs.rmSync(path.join(dir, f), { force: true });
  writeTo(dir, files);
  return { restored: id, before: before && before.id, files: Object.keys(files).length };
}

function setNote(root, ch, id, note) {
  const f = path.join(store(root, ch.name), id, 'version.json');
  const m = readMeta(root, ch.name, id);
  if (!m) throw new Error(`${ch.name} has no version "${id}"`);
  m.note = String(note || ''); m.auto = false; // a noted version is kept like a hand-saved one
  fs.writeFileSync(f, JSON.stringify(m, null, 2));
  return m;
}

function remove(root, ch, id) {
  if (!readMeta(root, ch.name, id)) throw new Error(`${ch.name} has no version "${id}"`);
  fs.rmSync(path.join(store(root, ch.name), id), { recursive: true, force: true });
}

// Build a version's art (the same build as rigkit build) into a scratch folder,
// registered as `key` so two versions can sit in one renderer. -> {art, ch}
function buildVersion(cfg, ch, id, key = ch.name) {
  const os = require('os');
  const { readRig, setupFor } = require('./config');
  const svg = require('./svg'), rive = require('./rive'), stamp = require('./stamp');
  let c = ch;
  if (id !== 'now') {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), `rigkit-v-${ch.name}-`));
    writeTo(tmp, filesOf(cfg.root, ch, id));
    c = { ...ch, rig: path.join(tmp, path.relative(charDir(ch), ch.rig)) };
  }
  const rig = readRig(c), setup = setupFor(cfg, c);
  const { rml, frame } = rive.scene(rig, setup, c);
  const art = svg.build(rig, setup, c, frame, stamp.sha(rml));
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'rigkit-vart-')), `${key}.rigkit.js`);
  fs.writeFileSync(file, `(function (g) { const art = ${JSON.stringify(art)}; ((g.rigkit = g.rigkit || {}).art = g.rigkit.art || {})[${JSON.stringify(key)}] = art; if (typeof module === 'object' && module.exports) module.exports = art; })(typeof globalThis !== 'undefined' ? globalThis : window);\n`);
  return { art: file, ch: c };
}

// Two versions drawn at the same state, frame and inputs. -> {diff, images: [pngA, pngB], labels}
async function compare(cfg, ch, a, b = 'now', { state, frame = 0, inputs = null, size = 320, root } = {}) {
  const R = require('./render');
  const d = diff(root, ch, a, b);
  const { setupFor } = require('./config');
  const st = state || Object.keys(setupFor(cfg, ch).states)[0];
  const inp = R.inputsFor(cfg, ch, inputs);
  const has = Object.keys(inp).length;
  const sess = await R.open({ root, size, engine: has ? 'chromium' : undefined });
  const images = [];
  try {
    for (const [i, id] of [a, b].entries()) {
      const key = `${ch.name}__v${i}`;
      const built = buildVersion({ ...cfg, root }, ch, id, key);
      await sess.load(key, built.art, null, { cfg, ch: built.ch });
      images.push(await sess.frame(key, st, +frame || 0, { kind: 'svg', inputs: inp }));
    }
  } finally { await sess.close(); }
  return { diff: d, state: st, frame: +frame || 0, images, labels: [a, b] };
}

function describe(v) {
  const d = new Date(v.at), p = (n) => String(n).padStart(2, '0'), when = isNaN(d) ? String(v.at) : `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
  return `${v.id}  ${when}  ${v.by || ''}${v.auto ? ' (auto)' : ''}${v.current ? ' = now' : ''}  ${v.note || ''}`.trim();
}

// Before an agent's edit: save the character unless an agent version of it was
// saved in the last SESSION_MS (one version per working stretch, not per edit).
const SESSION_MS = 15 * 60 * 1000;
function beforeAgentEdit(cfgFile, name, tool) {
  try {
    if (!name) return null;
    const { load } = require('./config');
    const cfg = load(cfgFile), root = path.dirname(cfgFile), ch = cfg.characters.find((c) => c.name === name);
    if (!ch) return null;
    const recent = own(root, name).find((v) => v.by === 'agent' && Date.now() - Date.parse(v.at) < SESSION_MS);
    if (recent) return null;
    return save(root, ch, { note: `before the agent's edits (${tool})`, by: 'agent', auto: true });
  } catch (e) { return null; }
}

const USAGE = 'rigkit versions <char> [list] | save [note] | compare <a> [b] [--state s --frame n --view v] | restore <id> | note <id> <text> | rm <id>   (ids from list; "now" is the current state; git:<sha> a commit)';

// The one entry point for the CLI, MCP and the studio. -> {text, images, data}
async function run(cfgFile, argv, { by = 'you', size } = {}) {
  const { load } = require('./config');
  const cfg = load(cfgFile), root = path.dirname(cfgFile);
  const flags = {}, pos = [];
  for (let i = 0; i < argv.length; i++) { const x = String(argv[i]); if (x.startsWith('--')) { const v = argv[i + 1]; if (v != null && !String(v).startsWith('--')) { flags[x.slice(2)] = v; i++; } else flags[x.slice(2)] = true; } else pos.push(x); }
  const [name, sub = 'list', ...rest] = pos;
  if (!name) throw new Error(USAGE);
  const ch = cfg.characters.find((c) => c.name === name);
  if (!ch) throw new Error(`no character "${name}"`);
  if (sub === 'list') {
    const vs = list(root, ch, { git: !flags['no-git'] });
    let states = [];
    try { states = Object.keys(require('./config').setupFor(cfg, ch).states); } catch (e) { /* not drawn */ }
    return { text: vs.length ? `${name}'s versions (newest first):\n${vs.map(describe).join('\n')}` : `${name} has no versions yet (rigkit versions ${name} save "a note")`, data: vs.map(({ files, ...v }) => v), states };
  }
  if (sub === 'save') {
    const v = save(root, ch, { note: rest.join(' ') || flags.note || '', by });
    return { text: v ? `saved ${name} as ${v.id}${v.note ? ` (${v.note})` : ''}` : `${name} has no files to save`, data: v && { id: v.id } };
  }
  if (sub === 'compare') {
    if (!rest[0]) throw new Error(USAGE);
    // --view: a view (or its number) for a character whose input picks the view; else the animation's own view shows.
    let inputs = null;
    if (flags.view != null) {
      const setup = require('./config').setupFor(cfg, ch);
      const defs = (typeof setup.inputs === 'function' ? setup.inputs(ch.options) : setup.inputs) || {};
      const vi = Object.entries(defs).find(([, d]) => d && d.views);
      if (vi) {
        const i = /^\d+$/.test(String(flags.view)) ? +flags.view : vi[1].views.findIndex((v) => v.view === flags.view && !v.mirror);
        if (i < 0 || i >= vi[1].views.length) throw new Error(`${name} has no view "${flags.view}" (${vi[1].views.filter((v) => !v.mirror).map((v) => v.view).join(', ')})`);
        inputs = { [vi[0]]: i };
      }
    }
    const r = await compare(cfg, ch, rest[0], rest[1] || 'now', { state: flags.state, frame: flags.frame, inputs, size: size || +flags.size || 320, root });
    const d = r.diff, n = d.added.length + d.removed.length + d.changed.length;
    const lines = [`${name}: ${r.labels[0]} (left) vs ${r.labels[1]} (right), ${r.state} frame ${r.frame}${inputs ? `, the ${flags.view} view` : ''}`,
      n ? `${n} file${n === 1 ? '' : 's'} differ: ${[...d.changed.map((f) => `~${f}`), ...d.added.map((f) => `+${f}`), ...d.removed.map((f) => `-${f}`)].join(', ')}` : 'no files differ',
      d.parts.length ? `parts changed: ${d.parts.join(', ')}` : ''].filter(Boolean);
    return { text: lines.join('\n'), images: r.images, data: { diff: d, state: r.state, frame: r.frame } };
  }
  if (sub === 'restore') {
    if (!rest[0]) throw new Error(USAGE);
    const r = restore(root, ch, rest[0], { by });
    return { text: `${name} is back to ${r.restored} (${r.files} files)${r.before ? `; what it was is saved as ${r.before}, so this can be undone` : ''}. Rebuild to see it in the app (rigkit build --only ${name}).`, data: r };
  }
  if (sub === 'note') { const m = setNote(root, ch, rest[0], rest.slice(1).join(' ')); return { text: `${m.id}: ${m.note}` }; }
  if (sub === 'rm') { remove(root, ch, rest[0]); return { text: `deleted ${name}'s version ${rest[0]}` }; }
  throw new Error(USAGE);
}

module.exports = { run, USAGE, beforeAgentEdit, SESSION_MS,  list, save, diff, restore, compare, setNote, remove, filesOf, filesNow, buildVersion, describe, store, AUTO_KEEP };
