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
// The files that may name rigkit's code: the settings, drawing code, and any
// script of the project's (helpers the settings require, say). Only paths that
// lead into rigkit change.
const POINTED = /\.(js|cjs|py)$/;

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
  if (/\.c?js$/.test(rel)) return text.replace(/require\((['"])([^'"]+)\1\)/g, (m, q, p) => ((p.startsWith('.') || path.isAbsolute(p)) && swap(q, p) ? `require(${swap(q, p)})` : m));
  return text.replace(/(os\.path\.join\(os\.path\.dirname\(os\.path\.abspath\(__file__\)\),\s*)(['"])([^'"]+)\2/g, (m, head, q, p) => { const s = swap(q, p); return s ? head + s : m; });
}
// ...and pointed at the running rigkit, for the working copy.
function pointed(rel, text) {
  if (!POINTED.test(rel)) return text;
  const at = (q, sub) => `${q}${path.join(KIT, ...sub.split('/').filter(Boolean)).split(path.sep).join('/')}${q}`;
  // Only where neutral() put them: inside require(...) in scripts, after the drawing code's path join in Python.
  if (/\.c?js$/.test(rel)) return text.replace(/require\((['"])rigkit:([^'"]*)\1\)/g, (m, q, sub) => `require(${at(q, sub)})`);
  return text.replace(/(os\.path\.join\(os\.path\.dirname\(os\.path\.abspath\(__file__\)\),\s*)(['"])rigkit:([^'"]*)\2/g, (m, head, q, sub) => head + at(q, sub));
}
const isText = (rel) => /\.(js|cjs|py)$/.test(rel);
const toStore = (rel, buf, base) => (POINTED.test(rel) && isText(rel) ? Buffer.from(neutral(rel, buf.toString('utf8'), base), 'utf8') : buf);
const toCopy = (rel, buf) => (POINTED.test(rel) && isText(rel) ? Buffer.from(pointed(rel, buf.toString('utf8')), 'utf8') : buf);

// Where a project file's working copy goes.
const workOf = (file) => path.join(path.dirname(path.resolve(file)), '.rigkit', 'work');

// What the copy held at the last sync: {path -> {rev, hash}} (hash of the file as written to the copy).
// What's laid out in a folder (the working copy, a files view): per path, the
// revision and content hash of the entry it came from, and its bytes' hash.
// Kept beside the project file in .rigkit/ (per machine, never committed): if
// it lived in the .barare, switching git branches would bring back another
// time's notes, and an old branch's files would be saved over the new one.
const COPIES = new Map();
function copiesDb(file) {
  const f = path.join(path.dirname(path.resolve(file)), '.rigkit', 'copies.sqlite');
  if (COPIES.has(f)) return COPIES.get(f);
  fs.mkdirSync(path.dirname(f), { recursive: true });
  const db = new (B.sqlite().DatabaseSync)(f);
  db.exec('PRAGMA busy_timeout = 5000; PRAGMA journal_mode = WAL; CREATE TABLE IF NOT EXISTS copies(folder TEXT NOT NULL, path TEXT NOT NULL, rev INTEGER NOT NULL, hash TEXT NOT NULL, ehash TEXT, PRIMARY KEY(folder, path))');
  COPIES.set(f, db);
  return db;
}
function seen(p, folder) {
  const db = copiesDb(p.file);
  let rows = db.prepare('SELECT path, rev, hash, ehash FROM copies WHERE folder = ?').all(folder);
  // Notes from before they moved out of the project file: taken once, then dropped from it.
  if (!rows.length) {
    let old = [];
    try { old = p.db.prepare('SELECT path, rev, hash FROM copies WHERE folder = ?').all(folder); } catch (e) { /* none */ }
    if (old.length) {
      const now = new Map(p.list().map((e) => [e.path, e]));
      for (const r of old) { const e = now.get(r.path); mark(p, folder, r.path, r.rev, r.hash, e && e.rev === r.rev ? e.hash : null); }
      try { p.db.prepare('DELETE FROM copies WHERE folder = ?').run(folder); } catch (e) { /* read-only */ }
      rows = db.prepare('SELECT path, rev, hash, ehash FROM copies WHERE folder = ?').all(folder);
    }
  }
  return new Map(rows.map((r) => [r.path, { rev: r.rev, hash: r.hash, ehash: r.ehash }]));
}
function mark(p, folder, rel, rev, hash, ehash = null) {
  const db = copiesDb(p.file);
  if (rev == null) db.prepare('DELETE FROM copies WHERE folder = ? AND path = ?').run(folder, rel);
  else db.prepare('INSERT INTO copies(folder, path, rev, hash, ehash) VALUES(?, ?, ?, ?, ?) ON CONFLICT(folder, path) DO UPDATE SET rev = excluded.rev, hash = excluded.hash, ehash = excluded.ehash').run(folder, rel, rev, hash, ehash);
}
function forget(p, folder) { copiesDb(p.file).prepare('DELETE FROM copies WHERE folder = ?').run(folder); }
// The same entry it was laid out from (a revision number alone can repeat on another git branch).
const sameEntry = (w, e) => w && (w.ehash ? w.ehash === e.hash : w.rev === e.rev);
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
    const entries = new Map(p.list().map((e) => [e.path, e]));
    for (const rel of here) {
      const abs = path.join(work, ...rel.split('/'));
      const buf = fs.readFileSync(abs), h = B.hashOf(buf), w = was.get(rel);
      if (w && w.hash === h) continue;
      if (!w && entries.has(rel)) {
        // Laid out before any notes were kept here: the same as the file, or kept aside as yours.
        // (Compared as stored: the paths to rigkit's code in a copy depend on where it is.)
        const e = entries.get(rel), stored = toStore(rel, buf, path.dirname(abs));
        if (B.hashOf(Buffer.isBuffer(stored) ? stored : Buffer.from(stored)) !== e.hash) { fs.writeFileSync(abs + '.mine', buf); out.clashes.push({ path: rel, message: `${rel} in the working copy didn't match the project file, which wins.` }); }
        mark(p, work, rel, -1, ''); // laid out below
        continue;
      }
      try {
        const r = p.put(rel, toStore(rel, buf, path.dirname(abs)), { by, base: w ? w.rev : 0 });
        if (r.merged) out.merged.push(rel); else if (r.changed) out.saved.push(rel);
        const now = toCopy(rel, p.get(rel, { as: 'buffer' }).data);
        if (!now.equals(buf)) write(work, rel, now);
        mark(p, work, rel, r.rev, B.hashOf(now), p.db.prepare('SELECT hash FROM entries WHERE path = ?').get(rel).hash);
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
      if (sameEntry(w, e)) { if (!w.ehash) mark(p, work, e.path, w.rev, w.hash, e.hash); continue; }
      const buf = toCopy(e.path, p.blob(e.hash));
      write(work, e.path, buf);
      mark(p, work, e.path, e.rev, B.hashOf(buf), e.hash);
      out.written.push(e.path);
    }
    for (const [rel] of now) if (!inFile.has(rel)) { fs.rmSync(path.join(work, ...rel.split('/')), { force: true }); mark(p, work, rel, null); out.deleted.push(rel); }
  });
  linkOut(file, work, p.list().map((e) => e.path));
  return out;
}

// Builds land in the project's own folder, not in the copy: the build folder and
// every other place the settings send output (an app's art, runtime and behavior
// modules). A folder that also holds the project's content is never replaced by
// a link; the one output file in it is linked instead.
function linkOut(file, work, content) {
  const top = path.dirname(path.resolve(file)), linked = [];
  const holds = (d) => content.some((c) => c.startsWith(d + '/'));
  const CP = require('./codeproject');
  const link = (real, inCopy, type) => {
    let st = null; try { st = fs.lstatSync(inCopy); } catch (e) { /* not there */ }
    if (st && st.isSymbolicLink()) { if (path.resolve(path.dirname(inCopy), fs.readlinkSync(inCopy)) === real) return; fs.unlinkSync(inCopy); }
    else if (st) fs.rmSync(inCopy, { recursive: true, force: true });
    fs.mkdirSync(path.dirname(inCopy), { recursive: true });
    fs.symlinkSync(real, inCopy, type);
  };
  // The app's own scripts the settings use come from the app (first: the settings load below).
  // One already in the project file stays as it is there.
  for (const rel of CP.borrowed(work, top)) if (!content.includes(rel) && fs.existsSync(path.join(top, rel)) && !fs.existsSync(path.join(work, rel))) link(path.join(top, rel), path.join(work, rel), 'file');
  for (const o of CP.outputsOf(work)) {
    const dir = o.dir || path.posix.dirname(o.file);
    const rel = dir !== '.' && !holds(dir) ? dir : o.file;
    if (!rel || content.includes(rel) || linked.some((l) => rel === l || rel.startsWith(l + '/'))) continue;
    const inCopy = path.join(work, rel), real = path.join(top, rel), isDir = rel === dir;
    linked.push(rel);
    fs.mkdirSync(isDir ? real : path.dirname(real), { recursive: true });
    link(real, inCopy, isDir ? 'dir' : 'file');
  }
}

// The project file for a folder: the one .barare in it (or the one named), if any.
function find(dir = process.cwd(), named) {
  if (named) return path.resolve(dir, named);
  if (fs.existsSync(path.join(dir, 'rigkit.config.js'))) return null; // a folder project
  const l = fs.readdirSync(dir).filter((f) => /\.barare$/i.test(f));
  if (l.length > 1) throw new Error(`there are several project files here (${l.join(', ')}): name one with --project`);
  return l.length ? path.join(dir, l[0]) : null;
}

module.exports = { seen, mark, forget, sameEntry, sync, find, workOf, neutral, pointed, rigkitRoot, toStore, toCopy, KIT };
