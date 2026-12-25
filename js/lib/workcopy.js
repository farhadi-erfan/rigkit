// The working copy of a project file. rigkit's drawing (Python), builds and
// renderer need real files, so a .barare is laid out in .rigkit/work next to
// it, and every change made there is saved back into the project file.
// Design: docs/design/project-file.md.
//
//   project/
//     art.barare          the project (what you keep, share and commit)
//     rigkit-build/       built art the app imports (as before)
//     .rigkit/work/       the working copy (rigkit's cache, never edited by hand)
//
// Paths to rigkit's own code (a config's presets, draw.py's python folder) are
// kept in the project file as "rigkit:<path inside rigkit>", so a project
// doesn't depend on where rigkit was installed; the working copy points them at
// the rigkit that's running.
//
// sync(): saves what changed in the copy (with the revision it started from:
// edits to different fields of the same document merge; clashes are reported
// and the copy keeps your version as <file>.mine), then lays out what changed
// in the project file.
'use strict';
const fs = require('fs');
const path = require('path');
const B = require('./barare');

const KIT = fs.realpathSync(path.join(__dirname, '..', '..'));
const POINTED = /(^|\/)(rigkit\.config\.js|draw\.py)$/; // the files that name rigkit's code

// The rigkit a path is inside, if any: its root folder.
function rigkitRoot(abs) {
  // The nearest part of the path that exists (a require may leave out ".js").
  let d = abs;
  while (!fs.existsSync(d)) { const up = path.dirname(d); if (up === d) return null; d = up; }
  d = fs.realpathSync(d);
  for (let i = 0; i < 12; i++) {
    const pj = path.join(d, 'package.json');
    if (fs.existsSync(pj)) { try { if (JSON.parse(fs.readFileSync(pj, 'utf8')).name === 'rigkit') return d; } catch (e) { /* not it */ } }
    const up = path.dirname(d);
    if (up === d) return null;
    d = up;
  }
  return null;
}

// A file's text with its paths to rigkit's code made neutral ("rigkit:<sub>").
// base: the folder the file sits in on disk (relative paths are resolved from it).
function neutral(rel, text, base) {
  if (!POINTED.test(rel)) return text;
  const swap = (q, p) => {
    if (p.startsWith('rigkit:')) return null;
    const abs = path.isAbsolute(p) ? p : path.resolve(base, p);
    const root = rigkitRoot(abs);
    if (!root) return null;
    // The part that exists, resolved (a link to rigkit), plus what's left of the path as written.
    let have = abs; const rest = [];
    while (!fs.existsSync(have)) { rest.unshift(path.basename(have)); have = path.dirname(have); }
    const sub = path.relative(root, path.join(fs.realpathSync(have), ...rest)).split(path.sep).join('/');
    return `${q}rigkit:${sub}${q}`;
  };
  if (/\.js$/.test(rel)) return text.replace(/require\((['"])([^'"]+)\1\)/g, (m, q, p) => ((p.startsWith('.') || path.isAbsolute(p)) && swap(q, p) ? `require(${swap(q, p)})` : m));
  return text.replace(/(os\.path\.join\(os\.path\.dirname\(os\.path\.abspath\(__file__\)\),\s*)(['"])([^'"]+)\2/g, (m, head, q, p) => { const s = swap(q, p); return s ? head + s : m; });
}
// ...and pointed at the running rigkit, for the working copy.
function pointed(rel, text) {
  if (!POINTED.test(rel)) return text;
  return text.replace(/(['"])rigkit:([^'"]*)\1/g, (m, q, sub) => `${q}${path.join(KIT, ...sub.split('/').filter(Boolean)).split(path.sep).join('/')}${q}`);
}
const isText = (rel) => /\.(js|py)$/.test(rel);
const toStore = (rel, buf, base) => (POINTED.test(rel) && isText(rel) ? Buffer.from(neutral(rel, buf.toString('utf8'), base), 'utf8') : buf);
const toCopy = (rel, buf) => (POINTED.test(rel) && isText(rel) ? Buffer.from(pointed(rel, buf.toString('utf8')), 'utf8') : buf);

// Where a project file's working copy goes.
const workOf = (file) => path.join(path.dirname(path.resolve(file)), '.rigkit', 'work');

// What the copy held at the last sync: {path -> {rev, hash}} (hash of the file as written to the copy).
function seen(p, work) {
  p.db.exec('CREATE TABLE IF NOT EXISTS copies(folder TEXT NOT NULL, path TEXT NOT NULL, rev INTEGER NOT NULL, hash TEXT NOT NULL, PRIMARY KEY(folder, path))');
  return new Map(p.db.prepare('SELECT path, rev, hash FROM copies WHERE folder = ?').all(work).map((r) => [r.path, { rev: r.rev, hash: r.hash }]));
}
function mark(p, work, rel, rev, hash) {
  if (rev == null) p.db.prepare('DELETE FROM copies WHERE folder = ? AND path = ?').run(work, rel);
  else p.db.prepare('INSERT INTO copies(folder, path, rev, hash) VALUES(?, ?, ?, ?) ON CONFLICT(folder, path) DO UPDATE SET rev = excluded.rev, hash = excluded.hash').run(work, rel, rev, hash);
}
function write(work, rel, buf) { const f = path.join(work, ...rel.split('/')); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, buf); }

// Saves the copy's changes, then lays out the project file's -> {saved, merged, removed, written, deleted, clashes}.
function sync(file, { by = 'rigkit' } = {}) {
  const p = B.open(file);
  const work = workOf(file);
  fs.mkdirSync(work, { recursive: true });
  const out = { saved: [], merged: [], removed: [], written: [], deleted: [], clashes: [] };
  p.tx(() => {
    const was = seen(p, work);
    // 1. What changed in the copy goes in.
    const here = new Set(B.contentOf(work));
    for (const rel of here) {
      const abs = path.join(work, ...rel.split('/'));
      const buf = fs.readFileSync(abs), h = B.hashOf(buf), w = was.get(rel);
      if (w && w.hash === h) continue;
      try {
        const r = p.put(rel, toStore(rel, buf, path.dirname(abs)), { by, base: w ? w.rev : 0 });
        if (r.merged) out.merged.push(rel); else if (r.changed) out.saved.push(rel);
        const now = toCopy(rel, p.get(rel, { as: 'buffer' }).data);
        if (!now.equals(buf)) write(work, rel, now);
        mark(p, work, rel, r.rev, B.hashOf(now));
      } catch (e) {
        if (e.code !== 'conflict') throw e;
        fs.writeFileSync(abs + '.mine', buf); // yours, kept beside it
        out.clashes.push({ path: rel, message: e.message });
        mark(p, work, rel, -1, ''); // laid out again below
      }
    }
    for (const [rel, w] of was) {
      if (here.has(rel) || w.rev < 0) continue;
      try { const r = p.del(rel, { by, base: w.rev }); if (r.changed) out.removed.push(rel); mark(p, work, rel, null); } catch (e) { if (e.code !== 'conflict') throw e; out.clashes.push({ path: rel, message: e.message }); mark(p, work, rel, -1, ''); }
    }
    // 2. What changed in the project file comes out.
    const now = seen(p, work), inFile = new Set();
    for (const e of p.list()) {
      inFile.add(e.path);
      const w = now.get(e.path);
      if (w && w.rev === e.rev) continue;
      const buf = toCopy(e.path, p.blob(e.hash));
      write(work, e.path, buf);
      mark(p, work, e.path, e.rev, B.hashOf(buf));
      out.written.push(e.path);
    }
    for (const [rel] of now) if (!inFile.has(rel)) { fs.rmSync(path.join(work, ...rel.split('/')), { force: true }); mark(p, work, rel, null); out.deleted.push(rel); }
  });
  linkOut(file, work);
  return out;
}

// Builds land in the project's own folder (rigkit-build, or the config's out), not in the copy.
function linkOut(file, work) {
  let rel = 'rigkit-build';
  try { const src = fs.readFileSync(path.join(work, 'rigkit.config.js'), 'utf8'); const m = /\bout\s*:\s*(['"])([^'"]+)\1/.exec(src); if (m && !path.isAbsolute(m[2]) && !m[2].startsWith('..')) rel = m[2]; } catch (e) { /* default */ }
  const inCopy = path.join(work, rel), real = path.join(path.dirname(path.resolve(file)), rel);
  fs.mkdirSync(real, { recursive: true });
  try { if (fs.lstatSync(inCopy).isSymbolicLink()) return; fs.rmSync(inCopy, { recursive: true, force: true }); } catch (e) { /* not there */ }
  fs.mkdirSync(path.dirname(inCopy), { recursive: true });
  fs.symlinkSync(real, inCopy, 'dir');
}

// The project file for a folder: the one .barare in it (or the one named), if any.
function find(dir = process.cwd(), named) {
  if (named) return path.resolve(dir, named);
  if (fs.existsSync(path.join(dir, 'rigkit.config.js'))) return null; // a folder project
  const l = fs.readdirSync(dir).filter((f) => /\.barare$/i.test(f));
  if (l.length > 1) throw new Error(`there are several project files here (${l.join(', ')}): name one with --project`);
  return l.length ? path.join(dir, l[0]) : null;
}

module.exports = { sync, find, workOf, neutral, pointed, rigkitRoot, toStore, toCopy, KIT };
