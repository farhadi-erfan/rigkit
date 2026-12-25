// The files view: one character of a project file laid out as plain files in a
// folder of its own (its drawing code, rig, poses, parts, behavior), for an
// agent or a person to edit with ordinary tools, then checked and taken back.
// Design: docs/design/project-file.md ("A files view for big edits").
//
//   rigkit files open <character> [--to dir]   lay it out (default .rigkit/files/<character>)
//   rigkit files status [dir|character]        what changed there since it was laid out
//   rigkit files save [dir|character]          check (parse, then build) and take it back
//   rigkit files close [dir|character]         drop the folder (refuses unsaved changes without --force)
//
// Each file remembers the revision it came from (the project file's copies
// table, keyed by the folder), so saving a stale copy merges edits to other
// fields and refuses a clash instead of overwriting newer work. The folder is
// never the source of truth: the project file is.
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const B = require('./barare');
const W = require('./workcopy');

const STAMP = '.rigkit-files.json';
const KEPT = /(^|\/)(\.rigkit-files\.json|[^/]*\.(mine|bak|orig|swp|tmp|pyc)|[^/]*~|\.DS_Store|__pycache__\/.*)$/; // never taken in

function seen(p, dir) {
  p.db.exec('CREATE TABLE IF NOT EXISTS copies(folder TEXT NOT NULL, path TEXT NOT NULL, rev INTEGER NOT NULL, hash TEXT NOT NULL, PRIMARY KEY(folder, path))');
  return new Map(p.db.prepare('SELECT path, rev, hash FROM copies WHERE folder = ?').all(dir).map((r) => [r.path, { rev: r.rev, hash: r.hash }]));
}
function mark(p, dir, rel, rev, hash) {
  if (rev == null) p.db.prepare('DELETE FROM copies WHERE folder = ? AND path = ?').run(dir, rel);
  else p.db.prepare('INSERT INTO copies(folder, path, rev, hash) VALUES(?, ?, ?, ?) ON CONFLICT(folder, path) DO UPDATE SET rev = excluded.rev, hash = excluded.hash').run(dir, rel, rev, hash);
}

// The character's folder inside the project file (from its config entry).
function prefixOf(file, name) {
  const work = W.workOf(file);
  const cfg = require('./config').load(path.join(work, 'rigkit.config.js'));
  const ch = cfg.characters.find((c) => c.name === name);
  if (!ch) throw new Error(`no character called ${name} (there are ${cfg.characters.map((c) => c.name).join(', ') || 'none'})`);
  const rel = path.relative(fs.realpathSync(work), fs.realpathSync(path.dirname(ch.rig))).split(path.sep).join('/');
  if (!rel || rel.startsWith('..')) throw new Error(`${name}'s folder isn't inside the project`);
  return rel + '/';
}

function stampOf(dir) {
  const f = path.join(dir, STAMP);
  if (!fs.existsSync(f)) throw new Error(`${dir} isn't a files view (no ${STAMP}): lay one out with rigkit files open <character>`);
  return JSON.parse(fs.readFileSync(f, 'utf8'));
}
// A folder given, or a character's default folder.
function dirFor(file, what) {
  if (what && fs.existsSync(path.join(path.resolve(what), STAMP))) return path.resolve(what);
  if (what && !/[/\\]/.test(what)) return path.join(path.dirname(path.resolve(file)), '.rigkit', 'files', what);
  if (what) return path.resolve(what);
  const base = path.join(path.dirname(path.resolve(file)), '.rigkit', 'files');
  const open = fs.existsSync(base) ? fs.readdirSync(base).filter((d) => fs.existsSync(path.join(base, d, STAMP))) : [];
  if (open.length === 1) return path.join(base, open[0]);
  throw new Error(open.length ? `several files views are open (${open.join(', ')}): name one` : 'no files view is open: rigkit files open <character>');
}

const filesIn = (dir) => B.contentOf(dir).filter((r) => !KEPT.test(r));

// Lays the character out. -> {dir, files}
function open(file, name, { to } = {}) {
  W.sync(file, { by: 'files' });
  const prefix = prefixOf(file, name);
  const dir = path.resolve(to || path.join(path.dirname(path.resolve(file)), '.rigkit', 'files', name));
  if (fs.existsSync(path.join(dir, STAMP))) {
    const st = stampOf(dir);
    if (st.prefix !== prefix || path.resolve(st.project) !== path.resolve(file)) throw new Error(`${dir} holds another files view (${st.character})`);
    if (changes(file, dir).changed.length) throw new Error(`${path.relative(process.cwd(), dir)} has unsaved changes: save them (rigkit files save) or close it with --force first`);
  } else if (fs.existsSync(dir) && fs.readdirSync(dir).length) throw new Error(`${dir} isn't empty: pick another folder with --to`);
  fs.mkdirSync(dir, { recursive: true });
  const p = B.open(file);
  const files = [];
  try {
    p.tx(() => {
      for (const [rel] of seen(p, dir)) mark(p, dir, rel, null);
      for (const e of p.list(prefix)) {
        const sub = e.path.slice(prefix.length), buf = W.toCopy(e.path, p.blob(e.hash));
        const f = path.join(dir, ...sub.split('/'));
        fs.mkdirSync(path.dirname(f), { recursive: true });
        fs.writeFileSync(f, buf);
        mark(p, dir, e.path, e.rev, B.hashOf(buf));
        files.push(sub);
      }
    });
  } finally { p.close(); }
  fs.writeFileSync(path.join(dir, STAMP), JSON.stringify({ 'rigkit-files': 1, project: path.resolve(file), character: name, prefix, opened: new Date().toISOString() }, null, 1) + '\n');
  return { dir, files };
}

// What changed in the folder since it was laid out. -> {changed: [{path, how}], prefix, character}
function changes(file, dir) {
  const st = stampOf(dir), p = B.open(file);
  try {
    const was = seen(p, dir), here = new Set(filesIn(dir).map((s) => st.prefix + s)), out = [];
    for (const rel of here) {
      const w = was.get(rel), h = B.hashOf(fs.readFileSync(path.join(dir, ...rel.slice(st.prefix.length).split('/'))));
      if (!w) out.push({ path: rel, how: 'added' }); else if (w.hash !== h) out.push({ path: rel, how: 'changed', base: w.rev, now: p.rev(rel) });
    }
    for (const [rel, w] of was) if (!here.has(rel)) out.push({ path: rel, how: 'removed', base: w.rev });
    return { changed: out, prefix: st.prefix, character: st.character };
  } finally { p.close(); }
}

// Each changed file must read as what it is. -> [problems]
function parseCheck(dir, prefix, changed) {
  const bad = [];
  for (const c of changed) {
    if (c.how === 'removed') continue;
    const f = path.join(dir, ...c.path.slice(prefix.length).split('/')), sub = c.path.slice(prefix.length);
    const text = () => fs.readFileSync(f, 'utf8');
    if (/\.json$/i.test(f)) { try { JSON.parse(text()); } catch (e) { bad.push(`${sub}: not valid JSON (${e.message})`); } }
    else if (/\.py$/i.test(f)) {
      const r = spawnSync(process.env.RIGKIT_PYTHON || 'python3', ['-c', 'import ast,sys; ast.parse(open(sys.argv[1]).read(), sys.argv[1])', f], { encoding: 'utf8' });
      if (r.error) bad.push(`${sub}: Python isn't available to check it (${r.error.message})`);
      else if (r.status !== 0) bad.push(`${sub}: ${(r.stderr || '').trim().split('\n').slice(-2).join(' ')}`);
    } else if (/\.svg$/i.test(f) && !/<svg[\s>]/.test(text())) bad.push(`${sub}: not an SVG`);
  }
  return bad;
}

// The character still builds with the folder's files: in a throwaway copy of the working copy. -> problem or null
function buildCheck(file, dir, prefix, character, drew) {
  const work = W.workOf(file), tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'rigkit-files-'));
  try {
    fs.cpSync(work, tmp, { recursive: true, filter: (src) => !fs.lstatSync(src).isSymbolicLink() });
    const into = path.join(tmp, ...prefix.split('/'));
    fs.rmSync(into, { recursive: true, force: true });
    fs.cpSync(dir, into, { recursive: true, filter: (src) => !KEPT.test(path.relative(dir, src).split(path.sep).join('/')) });
    // A changed drawing is run (building alone uses the parts already drawn).
    if (drew) {
      const py = path.join(into, 'draw.py');
      const d = spawnSync(process.env.RIGKIT_PYTHON || 'python3', [py, '--parts'], { cwd: tmp, encoding: 'utf8', timeout: 180000 });
      if (d.error || d.status !== 0) return `${character}'s drawing fails: ${(d.error ? d.error.message : (d.stderr || '').trim().split('\n').filter(Boolean).slice(-2).join(' ')) || `exit ${d.status}`}`;
    }
    // Builds land in the throwaway copy (its build folder was a link to the project's, left out above).
    const r = spawnSync(process.execPath, [path.join(W.KIT, 'bin', 'rigkit.js'), 'build', '--only', character, '--config', path.join(tmp, 'rigkit.config.js')], { cwd: tmp, encoding: 'utf8', env: { ...process.env, RIGKIT_PROJECT_FILE: '' } });
    if (r.status !== 0) return `${character} doesn't build with these files: ${((r.stderr || '') + (r.stdout || '')).trim().split('\n').filter(Boolean).slice(-3).join(' ')}`;
    return null;
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
}

// Checks, then takes the folder's changes into the project file. -> {saved, merged, removed, clashes, problems}
function save(file, dir, { by = 'files', build = true } = {}) {
  const c = changes(file, dir);
  const out = { saved: [], merged: [], removed: [], clashes: [], problems: [], character: c.character };
  if (!c.changed.length) return out;
  out.problems = parseCheck(dir, c.prefix, c.changed);
  out.drew = c.changed.some((x) => x.path === c.prefix + 'draw.py' && x.how !== 'removed');
  if (!out.problems.length && build) { const b = buildCheck(file, dir, c.prefix, c.character, out.drew); if (b) out.problems.push(b); }
  if (out.problems.length) return out;
  const p = B.open(file);
  try {
    p.tx(() => {
      for (const ch of c.changed) {
        const abs = path.join(dir, ...ch.path.slice(c.prefix.length).split('/'));
        try {
          if (ch.how === 'removed') { const r = p.del(ch.path, { by, base: ch.base }); if (r.changed) out.removed.push(ch.path); mark(p, dir, ch.path, null); continue; }
          const buf = fs.readFileSync(abs);
          const r = p.put(ch.path, W.toStore(ch.path, buf, path.dirname(path.join(W.workOf(file), ch.path))), { by, base: ch.how === 'added' ? 0 : ch.base });
          (r.merged ? out.merged : out.saved).push(ch.path);
          const now = W.toCopy(ch.path, p.get(ch.path, { as: 'buffer' }).data);
          if (!now.equals(buf)) fs.writeFileSync(abs, now); // merged with newer edits: the folder gets the result
          mark(p, dir, ch.path, r.rev, B.hashOf(now));
        } catch (e) {
          if (e.code !== 'conflict') throw e;
          out.clashes.push({ path: ch.path, message: e.message });
        }
      }
    });
  } finally { p.close(); }
  W.sync(file, { by }); // the working copy (studio, builds) follows
  return out;
}

function close(file, dir, { force = false } = {}) {
  const c = changes(file, dir);
  if (c.changed.length && !force) throw new Error(`${c.changed.length} unsaved change${c.changed.length === 1 ? '' : 's'} there: rigkit files save, or close with --force to drop them`);
  const p = B.open(file);
  try { p.tx(() => { for (const [rel] of seen(p, dir)) mark(p, dir, rel, null); }); } finally { p.close(); }
  fs.rmSync(dir, { recursive: true, force: true });
  return { closed: dir, dropped: c.changed.length };
}

const USAGE = `rigkit files open <character> [--to dir]   one character as plain files to edit (default .rigkit/files/<character>)
rigkit files status [dir|character]        what changed there
rigkit files save [dir|character] [--no-build]   check (parse, then build) and take the changes back into the project file
rigkit files close [dir|character] [--force]     drop the folder`;

// For the CLI and the agent tool. -> {text, data}
function run(file, argv, { by = 'files', to, build = true, force = false } = {}) {
  if (!file) throw new Error('The files view is for a project saved as one project file; this project is kept in folders, so edit its files where they are.');
  const [what, arg] = argv;
  const rel = (d) => path.relative(process.cwd(), d) || '.';
  if (what === 'open') {
    if (!arg) throw new Error(USAGE);
    const r = open(file, arg, { to });
    return { data: r, text: `${arg}'s ${r.files.length} file${r.files.length === 1 ? '' : 's'} are in ${rel(r.dir)}. Edit them, then rigkit files save ${arg}.` };
  }
  if (what === 'status') {
    const dir = dirFor(file, arg), c = changes(file, dir);
    return { data: { dir, ...c }, text: c.changed.length ? c.changed.map((x) => `${x.how.padEnd(8)}${x.path.slice(c.prefix.length)}${x.how === 'changed' && x.now !== x.base ? '  (changed in the project since: saving merges or reports a clash)' : ''}`).join('\n') : `nothing changed in ${rel(dir)}` };
  }
  if (what === 'save') {
    const dir = dirFor(file, arg), r = save(file, dir, { by, build });
    if (r.problems.length) return { data: r, failed: true, text: `Nothing saved:\n${r.problems.map((x) => `  ${x}`).join('\n')}` };
    const n = r.saved.length + r.merged.length + r.removed.length;
    const lines = [n ? `saved ${n} change${n === 1 ? '' : 's'} into ${path.basename(file)}${r.merged.length ? ` (${r.merged.length} merged with newer edits: the folder has the result)` : ''}` : 'nothing to save'];
    if (r.drew && n) lines.push(`the drawing changed: rigkit draw ${r.character || ''} (or From drawing in the studio) redraws its parts from it`.replace('  ', ' '));
    for (const c of r.clashes) lines.push(`not saved: ${c.message.replace(/ Load it again and redo the edit\.?$/, '')}. To start from the project's version: rigkit files close --force, then open it again, and redo the edit.`.replace('..', '.'));
    return { data: r, failed: !!r.clashes.length, text: lines.join('\n') };
  }
  if (what === 'close') { const r = close(file, dirFor(file, arg), { force }); return { data: r, text: `closed ${rel(r.closed)}${r.dropped ? ` (dropped ${r.dropped} unsaved change${r.dropped === 1 ? '' : 's'})` : ''}` }; }
  throw new Error(USAGE);
}

module.exports = { open, changes, save, close, run, USAGE, STAMP };
