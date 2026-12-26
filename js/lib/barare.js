// A rigkit project as one file: a .barare (SQLite, through Node's built-in
// node:sqlite). Design: docs/design/project-file.md.
//
// Inside, every piece of the project (a rig, a state's poses, a part's SVG,
// a drawing script, a picture) is an entry at its project path, e.g.
// "characters/cat/edits/poses.json". Content is stored once by its hash
// (blobs), so history costs only what changed, and the same picture used
// twice is kept once. Every save is a transaction and records a change.
//
// Revisions keep edits from silently overwriting each other: a save may say
// which revision it started from (base). If someone saved in between, JSON is
// merged when the two edits touch different fields; otherwise the save is
// refused with what clashed.
//
//   const B = require('./barare');
//   const p = B.open('art.barare', { create: true });
//   p.put('characters/cat/edits/poses.json', {...}, { by: 'studio', base: 3 });
//   p.get('characters/cat/edits/poses.json') -> { path, kind, rev, data, ... }
//   B.pack(folder, file) / B.unpack(file, folder)   (move a project in, or lay it out as files)
'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const zlib = require('zlib');

const FORMAT = 1;
const MAGIC = Buffer.from('SQLite format 3\0');
// The pieces of a project that are its content (not its builds, packages or caches).
const SKIP = /(^|\/)(\.git|node_modules|rigkit-build|rigkit-verify|rigkit-render|\.rigkit|exports|\.DS_Store)(\/|$)/;
const TEXT = /\.(json|py|svg|js|mjs|cjs|md|txt|css|html|csv|yml|yaml|gitignore)$/i;

function sqlite() {
  const warn = process.emitWarning;
  process.emitWarning = (w, ...a) => (String(w).includes('SQLite') ? undefined : warn.call(process, w, ...a));
  try { return require('node:sqlite'); } catch (e) { throw new Error(`rigkit needs Node 22.13 or newer for project files (this is ${process.version})`); } finally { process.emitWarning = warn; }
}
// JSON documents bigger than this are kept one top-level key per piece.
const SPLIT_OVER = 64 * 1024;
const hashOf = (buf) => crypto.createHash('sha256').update(buf).digest('hex');
const kindOf = (p) => (/\.json$/i.test(p) ? 'json' : TEXT.test(p) ? 'text' : 'bin');
const norm = (p) => {
  const n = String(p || '').replace(/\\/g, '/').replace(/^\.?\/+/, '');
  if (!n || n.split('/').some((s) => s === '..' || s === '')) throw new Error(`"${p}" isn't a path inside the project`);
  return n;
};
const isProjectFile = (f) => { try { const fd = fs.openSync(f, 'r'); const b = Buffer.alloc(16); fs.readSync(fd, b, 0, 16, 0); fs.closeSync(fd); return b.equals(MAGIC); } catch (e) { return false; } };

// Content as bytes, and back: JSON is kept as its exact text when it came as
// text (so a project round-trips byte for byte), and pretty-printed when it
// came as an object.
function toBuf(p, data) {
  if (Buffer.isBuffer(data)) return data;
  if (typeof data === 'string') return Buffer.from(data, 'utf8');
  if (kindOf(p) === 'json') return Buffer.from(JSON.stringify(data, null, 2) + '\n', 'utf8');
  throw new Error(`${p}: give text or bytes`);
}
function fromBuf(kind, buf, as) {
  if (as === 'buffer' || kind === 'bin') return buf;
  const s = buf.toString('utf8');
  if (as === 'text' || kind === 'text') return s;
  try { return JSON.parse(s); } catch (e) { return s; }
}

// ---- merging two JSON edits made from the same base ------------------------
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const plain = (v) => v && typeof v === 'object' && !Array.isArray(v);
function merge3(base, mine, theirs, at = '', clashes = []) {
  if (same(mine, theirs)) return mine;
  if (same(base, mine)) return theirs;
  if (same(base, theirs)) return mine;
  if (plain(base) && plain(mine) && plain(theirs)) {
    const out = {};
    for (const k of new Set([...Object.keys(base), ...Object.keys(mine), ...Object.keys(theirs)])) {
      const v = merge3(base[k], mine[k], theirs[k], at ? `${at}.${k}` : k, clashes);
      if (v !== undefined) out[k] = v;
    }
    return out;
  }
  clashes.push(at || '(the whole document)');
  return mine;
}

class Project {
  constructor(file, db) { this.file = file; this.db = db; this.depth = 0; }

  tx(fn) {
    if (this.depth) return fn();
    this.db.exec('BEGIN IMMEDIATE');
    this.depth++;
    this.stamp = Date.now(); // every change in one transaction shares its time: one edit in the history
    // After each save the log goes back into the file, so the .barare alone (what git commits, what gets copied) is complete.
    try { const r = fn(); this.depth--; this.stamp = 0; this.db.exec('COMMIT'); try { this.db.exec('PRAGMA wal_checkpoint(PASSIVE)'); } catch (x) { /* a reader holds it: next save */ } return r; } catch (e) { this.depth--; this.stamp = 0; try { this.db.exec('ROLLBACK'); } catch (x) { /* already gone */ } throw e; }
  }

  meta(key, value) {
    if (value === undefined) { const r = this.db.prepare('SELECT value FROM meta WHERE key = ?').get(key); return r ? JSON.parse(r.value) : undefined; }
    this.db.prepare('INSERT INTO meta(key, value) VALUES(?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(key, JSON.stringify(value));
    return value;
  }

  // Content by hash. Stored deflated when that saves space (text and JSON shrink
  // a lot, so keeping every revision of a big file stays affordable).
  //
  // A big JSON object (a character's animations, say) is kept as one piece per
  // top-level key plus a short list of those pieces (packed = 2), so a new
  // revision that changes one animation stores only that animation. The hash is
  // still the whole content's, so everything else sees one document.
  blob(hash) {
    const r = this.db.prepare('SELECT data, packed FROM blobs WHERE hash = ?').get(hash);
    if (!r) return null;
    if (r.packed === 2) {
      const obj = {};
      for (const [k, h] of JSON.parse(zlib.inflateRawSync(r.data).toString('utf8'))) obj[k] = JSON.parse(this.blob(h).toString('utf8'));
      return Buffer.from(JSON.stringify(obj, null, 2) + '\n', 'utf8');
    }
    return r.packed ? zlib.inflateRawSync(r.data) : Buffer.from(r.data);
  }
  keep(buf, { json = false } = {}) {
    const h = hashOf(buf);
    if (this.db.prepare('SELECT 1 FROM blobs WHERE hash = ?').get(h)) return h;
    if (json && buf.length > SPLIT_OVER) {
      let obj = null;
      try { obj = JSON.parse(buf.toString('utf8')); } catch (e) { /* not JSON after all */ }
      // Only when rebuilding gives back exactly these bytes.
      if (plain(obj) && Object.keys(obj).length > 1 && Buffer.from(JSON.stringify(obj, null, 2) + '\n', 'utf8').equals(buf)) {
        const list = Object.keys(obj).map((k) => [k, this.keep(Buffer.from(JSON.stringify(obj[k]), 'utf8'))]);
        this.db.prepare('INSERT INTO blobs(hash, data, packed, size) VALUES(?, ?, 2, ?)').run(h, zlib.deflateRawSync(Buffer.from(JSON.stringify(list), 'utf8')), buf.length);
        return h;
      }
    }
    const z = buf.length > 512 ? zlib.deflateRawSync(buf) : null, small = z && z.length < buf.length * 0.9;
    this.db.prepare('INSERT INTO blobs(hash, data, packed, size) VALUES(?, ?, ?, ?)').run(h, small ? z : buf, small ? 1 : 0, buf.length);
    return h;
  }

  // An entry -> {path, kind, rev, hash, size, updated, by, data} or null.
  // as: 'buffer' | 'text' | 'json' (default: by its kind).
  get(p, { as } = {}) {
    const r = this.db.prepare('SELECT * FROM entries WHERE path = ?').get(norm(p));
    if (!r) return null;
    return { ...r, data: fromBuf(r.kind, this.blob(r.hash), as) };
  }
  has(p) { return !!this.db.prepare('SELECT 1 FROM entries WHERE path = ?').get(norm(p)); }
  rev(p) { const r = this.db.prepare('SELECT rev FROM entries WHERE path = ?').get(norm(p)); return r ? r.rev : 0; }

  // Saves one entry -> {path, rev, changed, merged?}. base: the revision this
  // edit started from (0 for "it didn't exist"); leave it out to just save.
  put(p, data, { by = 'rigkit', base } = {}) {
    p = norm(p);
    return this.tx(() => {
      const cur = this.db.prepare('SELECT * FROM entries WHERE path = ?').get(p);
      let buf = toBuf(p, data), merged = false;
      if (base != null && (cur ? cur.rev : 0) !== base) {
        // Someone saved since: merge JSON edits that don't overlap.
        const kind = kindOf(p);
        const baseRow = base > 0 && this.db.prepare('SELECT hash FROM changes WHERE path = ? AND rev = ?').get(p, base);
        if (kind !== 'json' || !cur || !baseRow) throw conflict(p, base, cur, []);
        const clashes = [];
        const out = merge3(JSON.parse(this.blob(baseRow.hash).toString('utf8')), JSON.parse(buf.toString('utf8')), JSON.parse(this.blob(cur.hash).toString('utf8')), '', clashes);
        if (clashes.length) throw conflict(p, base, cur, clashes);
        buf = toBuf(p, out); merged = true;
      }
      const hash = this.keep(buf, { json: kindOf(p) === 'json' });
      if (cur && cur.hash === hash) return { path: p, rev: cur.rev, changed: false };
      const rev = (cur ? cur.rev : 0) + 1, at = this.stamp || Date.now();
      this.db.prepare('INSERT INTO entries(path, kind, rev, hash, size, updated, by) VALUES(?, ?, ?, ?, ?, ?, ?) ON CONFLICT(path) DO UPDATE SET kind = excluded.kind, rev = excluded.rev, hash = excluded.hash, size = excluded.size, updated = excluded.updated, by = excluded.by')
        .run(p, kindOf(p), rev, hash, buf.length, at, by);
      this.db.prepare('INSERT INTO changes(at, by, path, rev, hash) VALUES(?, ?, ?, ?, ?)').run(at, by, p, rev, hash);
      return { path: p, rev, changed: true, ...(merged ? { merged: true } : {}) };
    });
  }

  del(p, { by = 'rigkit', base } = {}) {
    p = norm(p);
    return this.tx(() => {
      const cur = this.db.prepare('SELECT rev FROM entries WHERE path = ?').get(p);
      if (!cur) return { path: p, changed: false };
      if (base != null && cur.rev !== base) throw conflict(p, base, cur, []);
      this.db.prepare('DELETE FROM entries WHERE path = ?').run(p);
      this.db.prepare('INSERT INTO changes(at, by, path, rev, hash) VALUES(?, ?, ?, ?, NULL)').run(this.stamp || Date.now(), by, p, cur.rev + 1);
      return { path: p, rev: cur.rev + 1, changed: true };
    });
  }

  // Entries under a folder ('' for all): [{path, kind, rev, size, updated, by}].
  list(prefix = '') {
    const pre = prefix ? norm(String(prefix).replace(/\/+$/, '')) + '/' : '';
    return this.db.prepare('SELECT path, kind, rev, hash, size, updated, by FROM entries WHERE path >= ? AND path < ? ORDER BY path').all(pre, pre + '\uffff');
  }

  // An entry's past: newest first [{rev, at, by, hash, deleted}]; and an old revision's content.
  history(p) { return this.db.prepare('SELECT rev, at, by, hash FROM changes WHERE path = ? ORDER BY seq DESC').all(norm(p)).map((r) => ({ ...r, deleted: r.hash == null })); }
  at(p, rev, { as } = {}) {
    const r = this.db.prepare('SELECT hash FROM changes WHERE path = ? AND rev = ?').get(norm(p), rev);
    return r && r.hash ? fromBuf(kindOf(p), this.blob(r.hash), as) : null;
  }
  // Changes after a position (the studio follows these): {changes: [{seq, at, by, path, rev, deleted}], end}.
  since(seq = 0) {
    const rows = this.db.prepare('SELECT seq, at, by, path, rev, hash FROM changes WHERE seq > ? ORDER BY seq LIMIT 1000').all(seq);
    return { changes: rows.map((r) => ({ seq: r.seq, at: r.at, by: r.by, path: r.path, rev: r.rev, deleted: r.hash == null })), end: rows.length ? rows[rows.length - 1].seq : seq };
  }

  // ---- the project's history as edits ----------------------------------------
  // An edit: the changes one program saved together (one save: they share its
  // time and who saved it). -> newest first [{id, at, by, paths, n}]; id is
  // the edit's last change, and what undo and back take.
  edits({ limit = 50, before } = {}) {
    const rows = this.db.prepare('SELECT seq, at, by, path FROM changes WHERE seq < ? ORDER BY seq DESC LIMIT 20000').all(before || Number.MAX_SAFE_INTEGER);
    const out = [];
    let g = null;
    for (const r of rows) {
      if (g && g.by === r.by && g.first === r.at) { g.first = r.at; g.from = r.seq; if (!g.paths.includes(r.path)) g.paths.push(r.path); g.n++; continue; }
      if (out.length >= limit) break;
      g = { id: r.seq, from: r.seq, at: r.at, first: r.at, by: r.by, paths: [r.path], n: 1 };
      out.push(g);
    }
    if (out.length > limit) out.length = limit;
    return out.map(({ first, ...e }) => ({ ...e, paths: e.paths.sort() }));
  }
  edit(id) {
    const e = this.edits({ limit: 1, before: Number(id) + 1 })[0];
    if (!e || e.id !== Number(id)) throw new Error(`no edit ${id} in the history (rigkit history lists them)`);
    return e;
  }

  // Undoes one edit: each piece it changed goes back to how it was before it,
  // unless that piece changed again since (those are skipped). One new edit.
  // -> {undone: [paths], skipped: [paths]}
  undo(id, { by = 'undo' } = {}) {
    return this.tx(() => {
      const e = this.edit(id), out = { undone: [], skipped: [] };
      for (const p of e.paths) {
        const rows = this.db.prepare('SELECT rev FROM changes WHERE path = ? AND seq BETWEEN ? AND ? ORDER BY seq').all(p, e.from, e.id);
        const before = rows[0].rev - 1;
        if (this.db.prepare('SELECT MAX(seq) AS s FROM changes WHERE path = ?').get(p).s > e.id) { out.skipped.push(p); continue; } // changed again since
        const old = before > 0 ? this.at(p, before, { as: 'buffer' }) : null;
        const r = old == null ? this.del(p, { by }) : this.put(p, old, { by });
        if (r.changed) out.undone.push(p);
      }
      return out;
    });
  }

  // The whole project as it was right after an edit. One new edit.
  // -> {changed: [paths]}
  back(id, { by = 'back' } = {}) {
    return this.tx(() => {
      const e = this.edit(id), out = { changed: [] };
      const then = this.db.prepare('SELECT c.path, c.hash FROM changes c JOIN (SELECT path, MAX(seq) AS s FROM changes WHERE seq <= ? GROUP BY path) m ON c.path = m.path AND c.seq = m.s').all(e.id);
      const was = new Map(then.map((r) => [r.path, r.hash]));
      for (const cur of this.db.prepare('SELECT path, hash FROM entries').all()) if (!was.has(cur.path) || was.get(cur.path) == null) { this.del(cur.path, { by }); out.changed.push(cur.path); }
      for (const [p, h] of was) {
        if (h == null) continue;
        const cur = this.db.prepare('SELECT hash FROM entries WHERE path = ?').get(p);
        if (cur && cur.hash === h) continue;
        this.put(p, this.blob(h), { by }); out.changed.push(p);
      }
      out.changed.sort();
      return out;
    });
  }

  close() {
    try { this.db.exec('PRAGMA wal_checkpoint(TRUNCATE)'); } catch (e) { /* closing anyway */ }
    this.db.close();
    OPEN.delete(this.file);
  }
}

function conflict(p, base, cur, clashes) {
  const e = new Error(`${p} changed since revision ${base} (now ${cur ? cur.rev : 'deleted'}${cur && cur.by ? `, by ${cur.by}` : ''})${clashes.length ? `: both changed ${clashes.slice(0, 5).join(', ')}` : ''}. Load it again and redo the edit.`);
  e.code = 'conflict'; e.rev = cur ? cur.rev : 0; e.clashes = clashes;
  return e;
}

const SCHEMA = `
  CREATE TABLE IF NOT EXISTS meta(key TEXT PRIMARY KEY, value TEXT NOT NULL);
  CREATE TABLE IF NOT EXISTS blobs(hash TEXT PRIMARY KEY, data BLOB NOT NULL, packed INTEGER NOT NULL DEFAULT 0, size INTEGER NOT NULL);
  CREATE TABLE IF NOT EXISTS entries(path TEXT PRIMARY KEY, kind TEXT NOT NULL, rev INTEGER NOT NULL, hash TEXT NOT NULL, size INTEGER NOT NULL, updated INTEGER NOT NULL, by TEXT);
  CREATE TABLE IF NOT EXISTS changes(seq INTEGER PRIMARY KEY AUTOINCREMENT, at INTEGER NOT NULL, by TEXT, path TEXT NOT NULL, rev INTEGER NOT NULL, hash TEXT);
  CREATE INDEX IF NOT EXISTS changes_path ON changes(path, rev);
  CREATE TABLE IF NOT EXISTS names(id TEXT PRIMARY KEY, at INTEGER NOT NULL, by TEXT, note TEXT, seq INTEGER NOT NULL);
`;

const OPEN = new Map(); // absolute file -> Project (one handle per file per process)
// Opens a project file. create: make it when missing. Refuses a file a newer
// rigkit wrote, and anything that isn't a project file.
function open(file, { create = false, name } = {}) {
  const f = path.resolve(file);
  if (OPEN.has(f)) return OPEN.get(f);
  const exists = fs.existsSync(f);
  if (!exists && !create) throw new Error(`there's no project file at ${file}`);
  if (exists && !isProjectFile(f)) throw new Error(`${file} isn't a rigkit project file`);
  const { DatabaseSync } = sqlite();
  if (!exists) fs.mkdirSync(path.dirname(f), { recursive: true });
  const db = new DatabaseSync(f);
  db.exec('PRAGMA busy_timeout = 5000; PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;');
  const p = new Project(f, db);
  p.tx(() => {
    db.exec(SCHEMA);
    const fmt = p.meta('format');
    if (fmt == null) { p.meta('format', FORMAT); p.meta('created', Date.now()); p.meta('name', name || path.basename(f).replace(/\.barare$/i, '')); }
    else if (fmt > FORMAT) { throw new Error(`${file} was saved by a newer rigkit (project format ${fmt}; this rigkit reads up to ${FORMAT}): update rigkit to open it`); }
    p.meta('rigkit', require('../../package.json').version);
  });
  OPEN.set(f, p);
  return p;
}

// ---- moving a project in and out ------------------------------------------
// The files of a project folder that are its content: [relative path].
// scope: only what it accepts (a code project's rigkit content, codeproject.js).
function contentOf(folder, scope = null) {
  const out = [];
  const walk = (d) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const abs = path.join(d, e.name), rel = path.relative(folder, abs).split(path.sep).join('/');
      if (SKIP.test(rel) || /\.barare(-wal|-shm)?$/i.test(e.name) || require('./secrets').isSecret(rel)) continue; // secrets stay in the folder
      if (e.isDirectory()) walk(abs); else if (e.isFile() && (!scope || scope(rel))) out.push(rel);
    }
  };
  walk(folder);
  return out.sort();
}

// A project folder into a project file -> {file, entries, bytes}. Each file
// keeps its exact bytes; the file must not exist yet (or be given replace).
function pack(folder, file, { by = 'rigkit migrate', replace = false, all = false } = {}) {
  const f = path.resolve(file);
  if (fs.existsSync(f)) { if (!replace) throw new Error(`${file} exists already`); for (const x of ['', '-wal', '-shm']) fs.rmSync(f + x, { force: true }); }
  const p = open(f, { create: true, name: path.basename(path.resolve(folder)) });
  const files = contentOf(folder, all ? null : require('./codeproject').scopeOf(folder));
  let bytes = 0;
  // Paths to rigkit's own code are kept neutral (workcopy.js), so the project
  // doesn't depend on where rigkit is installed.
  const W = require('./workcopy');
  p.tx(() => { for (const rel of files) { const abs = path.join(folder, rel), buf = fs.readFileSync(abs); bytes += buf.length; p.put(rel, W.toStore(rel, buf, path.dirname(abs)), { by }); } });
  return { file: f, entries: files.length, bytes };
}

// A project file laid out as files in a folder -> {folder, entries}.
function unpack(file, folder) {
  const p = open(file);
  const list = p.list();
  for (const e of list) {
    const to = path.join(folder, ...e.path.split('/'));
    fs.mkdirSync(path.dirname(to), { recursive: true });
    fs.writeFileSync(to, p.blob(e.hash));
  }
  return { folder: path.resolve(folder), entries: list.length };
}

// Does a project file hold exactly a folder's content? -> {same, missing, extra, differ}
function compare(file, folder, { all = false } = {}) {
  const p = open(file);
  const inFile = new Map(p.list().map((e) => [e.path, e.hash]));
  const onDisk = contentOf(folder, all ? null : require('./codeproject').scopeOf(folder));
  const missing = onDisk.filter((r) => !inFile.has(r));
  const W = require('./workcopy');
  const differ = onDisk.filter((r) => inFile.has(r) && inFile.get(r) !== hashOf(W.toStore(r, fs.readFileSync(path.join(folder, r)), path.dirname(path.join(folder, r)))));
  const extra = [...inFile.keys()].filter((r) => !onDisk.includes(r));
  return { same: !missing.length && !differ.length && !extra.length, missing, extra, differ };
}

// ---- command line -------------------------------------------------------------
const USAGE = `rigkit migrate [folder] [--out art.barare] [--replace] [--all]
                 a project's content (characters, scenarios, settings; not its builds,
                 packages or caches) into one project file, each file byte for byte,
                 then checked against the folder. The folder is left as it is.
                 In an app's folder only the rigkit content goes in: the settings
                 and scripts they need, characters, scenarios, behaviors (--all: everything)
rigkit barare <file> info | ls [folder] | cat <path> [--rev n] | history <path>
               | unpack <folder> | compare <folder>
                 look inside a project file, or lay it out as files`;
const kb = (n) => (n > 1e6 ? `${(n / 1e6).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1e3))} KB`);
function cmd(argv) {
  const C = require('./cli');
  const { pos, opt } = C.parseArgs(argv);
  C.checkFlags(opt, new Set(['out', 'replace', 'all', 'rev', 'json']), 'barare');
  const say = (text, data) => console.log(opt.json ? JSON.stringify(data !== undefined ? data : { text }, null, 2) : text);
  const [verb, ...rest] = pos;
  if (verb === 'migrate') {
    const folder = path.resolve(rest[0] || '.');
    if (!fs.existsSync(path.join(folder, 'rigkit.config.js'))) throw new Error(`${folder} isn't a rigkit project (no rigkit.config.js)`);
    const out = path.resolve(opt.out || path.join(folder, `${path.basename(folder)}.barare`));
    const r = pack(folder, out, { replace: !!opt.replace, all: !!opt.all });
    const c = compare(out, folder, { all: !!opt.all });
    const code = !opt.all && require('./codeproject').isCodeProject(folder);
    if (!c.same) throw new Error(`the project file doesn't match the folder (${[...c.missing, ...c.differ, ...c.extra].slice(0, 5).join(', ')}); nothing was changed in the folder`);
    open(out).close();
    try { if (require('child_process').spawnSync('git', ['rev-parse'], { cwd: path.dirname(out) }).status === 0) console.error('rigkit: this is a git repository: rigkit git setup gives readable diffs and merges for the project file'); } catch (e) { /* no git */ }
    return say(`${path.relative(process.cwd(), out) || out}: ${r.entries} files, ${kb(r.bytes)} of content in ${kb(fs.statSync(out).size)}; matches the folder file for file. The folder is unchanged.${code ? ' This folder is an app, so only its rigkit content went in (--all takes everything).' : ''}`, { ...r, size: fs.statSync(out).size, same: true });
  }
  if (verb !== 'barare' || !rest[0]) return console.log(USAGE);
  const [file, what = 'info', arg] = rest;
  const p = open(file);
  try {
    if (what === 'info') {
      const list = p.list(), n = p.db.prepare('SELECT COUNT(*) AS n FROM changes').get().n;
      const chars = [...new Set(list.map((e) => (/^characters\/([^/]+)\//.exec(e.path) || [])[1]).filter(Boolean))];
      return say([`${p.meta('name')} (project format ${p.meta('format')}, last saved by rigkit ${p.meta('rigkit')})`, `${list.length} files, ${kb(list.reduce((a, e) => a + e.size, 0))}; ${n} changes kept; file ${kb(fs.statSync(p.file).size)}`, chars.length ? `characters: ${chars.join(', ')}` : ''].filter(Boolean).join('\n'), { name: p.meta('name'), format: p.meta('format'), files: list.length, changes: n, characters: chars });
    }
    if (what === 'ls') { const l = p.list(arg || ''); return say(l.map((e) => `${e.path}  r${e.rev}  ${kb(e.size)}${e.by ? `  ${e.by}` : ''}`).join('\n') || '(nothing there)', l); }
    if (what === 'cat') {
      if (!arg) throw new Error('cat <path>');
      const data = opt.rev ? p.at(arg, +opt.rev, { as: 'buffer' }) : (p.get(arg, { as: 'buffer' }) || {}).data;
      if (!data) throw new Error(`there's no ${arg}${opt.rev ? ` at revision ${opt.rev}` : ''}`);
      return process.stdout.write(data);
    }
    if (what === 'history') { const h = p.history(arg); return say(h.map((x) => `r${x.rev}  ${new Date(x.at).toISOString().replace('T', ' ').slice(0, 19)}  ${x.by || ''}${x.deleted ? '  (deleted)' : ''}`).join('\n') || `no ${arg}`, h); }
    if (what === 'unpack') { if (!arg) throw new Error('unpack <folder>'); const r = unpack(file, arg); return say(`${r.entries} files into ${r.folder}`, r); }
    if (what === 'compare') { const c = compare(file, arg || '.'); return say(c.same ? 'the same, file for file' : [c.missing.length ? `only in the folder: ${c.missing.join(', ')}` : '', c.extra.length ? `only in the project file: ${c.extra.join(', ')}` : '', c.differ.length ? `different: ${c.differ.join(', ')}` : ''].filter(Boolean).join('\n'), c); }
    throw new Error(USAGE);
  } finally { p.close(); }
}

const isJson = (p) => kindOf(p) === 'json';
module.exports = { sqlite, isJson, cmd, USAGE, open, pack, unpack, compare, contentOf, isProjectFile, merge3, hashOf, FORMAT };
