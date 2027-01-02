// morshed's home: your projects, on this computer, at one address.
//
// A per-computer list of projects (projects.db in morshed's settings folder,
// ~/.config/morshed), and `morshed home`: a page listing them (recent, pinned,
// new, open, find) that opens each project's studio under /p/<id>/. Each
// project's studio runs as its own process (its keys and state stay its own),
// with the project's own morshed when it has one installed.
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const net = require('net');
const crypto = require('crypto');
const { spawn } = require('child_process');

const KIT = path.join(__dirname, '..', '..');
const dirOf = () => process.env.MORSHED_CONFIG_DIR || require('./oldname').home('.config');
const tilde = (p) => (p.startsWith(os.homedir() + path.sep) ? '~' + p.slice(os.homedir().length) : p);
const untilde = (p) => (p === '~' ? os.homedir() : p.startsWith('~/') ? path.join(os.homedir(), p.slice(2)) : p);

// ---- the list ----------------------------------------------------------------
let DB = null;
function db() {
  if (DB) return DB;
  const DatabaseSync = require('./state').sqlite();
  fs.mkdirSync(dirOf(), { recursive: true });
  DB = new DatabaseSync(path.join(dirOf(), 'projects.db'));
  DB.exec(`PRAGMA busy_timeout = 5000; PRAGMA journal_mode = WAL;
    CREATE TABLE IF NOT EXISTS projects (id TEXT PRIMARY KEY, path TEXT NOT NULL UNIQUE, name TEXT, opened INTEGER NOT NULL, pinned INTEGER NOT NULL DEFAULT 0, added INTEGER NOT NULL);`);
  return DB;
}
function close() { if (DB) { try { DB.close(); } catch (e) { /* closed */ } DB = null; } }
const idOf = (dir) => crypto.createHash('sha1').update(path.resolve(dir)).digest('hex').slice(0, 10);

// What a folder holds: a project kept in folders, one kept as one file, or neither.
function kindOf(dir) {
  try {
    if (fs.existsSync(require('./oldname').config(dir))) return 'folder';
    const files = fs.readdirSync(dir).filter((f) => /\.barare$/i.test(f));
    if (files.length === 1) return 'file';
    if (files.length > 1) return 'files';
  } catch (e) { return null; }
  return null;
}
// A project's name, its characters and when it last changed, for its card.
function infoOf(dir) {
  const kind = kindOf(dir);
  const out = { kind, exists: fs.existsSync(dir), characters: [], name: path.basename(dir) };
  if (kind === 'file') {
    const f = fs.readdirSync(dir).find((x) => /\.barare$/i.test(x));
    out.name = f.replace(/\.barare$/i, '');
    try {
      const B = require('./barare'), p = B.open(path.join(dir, f));
      out.characters = [...new Set(p.list('characters/').map((e) => e.path.split('/')[1]))];
      p.close();
    } catch (e) { /* unreadable: still listed */ }
  } else if (kind === 'folder') {
    try { out.characters = fs.readdirSync(path.join(dir, 'characters')).filter((c) => fs.existsSync(path.join(dir, 'characters', c, 'draw.py'))); } catch (e) { /* none yet */ }
  }
  return out;
}

// Note a project as opened now (the studio does this whenever it opens one).
function record(dir, { name } = {}) {
  dir = path.resolve(untilde(dir));
  const now = Date.now(), id = idOf(dir);
  db().prepare('INSERT INTO projects (id, path, name, opened, added) VALUES (?, ?, ?, ?, ?) ON CONFLICT(path) DO UPDATE SET opened = excluded.opened, name = COALESCE(excluded.name, projects.name)').run(id, dir, name || null, now, now);
  return id;
}
// Note a project without marking it opened (found on disk).
function add(dir) {
  dir = path.resolve(untilde(dir));
  db().prepare('INSERT OR IGNORE INTO projects (id, path, opened, added) VALUES (?, ?, 0, ?)').run(idOf(dir), dir, Date.now());
  return idOf(dir);
}
function get(id) { return db().prepare('SELECT * FROM projects WHERE id = ?').get(id) || null; }
function list() {
  return db().prepare('SELECT * FROM projects ORDER BY pinned DESC, opened DESC, added DESC').all().map((r) => ({ ...r, pinned: !!r.pinned, shown: tilde(r.path), ...infoOf(r.path), name: r.name || infoOf(r.path).name }));
}
// Every project's folder, without looking inside any.
const paths = () => db().prepare('SELECT path FROM projects ORDER BY pinned DESC, opened DESC').all().map((r) => r.path);
function pin(id, on = true) { db().prepare('UPDATE projects SET pinned = ? WHERE id = ?').run(on ? 1 : 0, id); }
function forget(id) { db().prepare('DELETE FROM projects WHERE id = ?').run(id); }

// Whether the studio should note this folder: not throwaway folders (tests,
// previews), unless morshed's settings folder was set on purpose.
function worthNoting(dir) {
  if (process.env.MORSHED_NO_RECENT) return false;
  if (process.env.MORSHED_CONFIG_DIR) return true;
  const real = (p) => { try { return fs.realpathSync(p); } catch (e) { return p; } };
  const t = real(os.tmpdir()), d = real(dir);
  // morshed's own folder (its examples and tests), or a copy of it.
  try { if (JSON.parse(fs.readFileSync(path.join(d, 'package.json'), 'utf8')).name.match(/^(morshed|rigkit)$/)) return false; } catch (e) { /* not morshed */ }
  return !d.startsWith(t + path.sep) && !d.startsWith('/private/tmp/') && !d.startsWith('/tmp/');
}
// The project a studio's root belongs to (a project file's working copy: the file's folder).
function projectDirOf(root) {
  root = path.resolve(root);
  if (path.basename(root) === 'work' && require('./oldname').isState(path.dirname(root))) return path.dirname(path.dirname(root));
  return root;
}

// Projects in a folder and below (a few levels; not into installed packages).
function find(from, { depth = 4, limit = 200 } = {}) {
  const found = [], SKIP = new Set(['node_modules', '.git', 'Library', '.morshed', '.rigkit', '.cache', 'morshed-build', 'rigkit-build', 'Applications', '.Trash']);
  const walk = (d, n) => {
    if (found.length >= limit) return;
    if (kindOf(d)) { found.push(d); return; }
    if (n >= depth) return;
    let names = []; try { names = fs.readdirSync(d, { withFileTypes: true }); } catch (e) { return; }
    for (const e of names) if (e.isDirectory() && !e.name.startsWith('.') && !SKIP.has(e.name)) walk(path.join(d, e.name), n + 1);
  };
  walk(path.resolve(untilde(from)), 0);
  return found;
}

// ---- the server ----------------------------------------------------------------
const freePort = () => new Promise((ok, no) => { const s = net.createServer(); s.unref(); s.on('error', no); s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => ok(p)); }); });
const reachable = (port) => new Promise((ok) => { const c = net.connect(port, '127.0.0.1'); c.on('connect', () => { c.end(); ok(true); }); c.on('error', () => ok(false)); });

// The morshed a project's studio runs with: the project's own, when it has one.
function morshedFor(dir) {
  const own = require('./oldname').installed(dir);
  if (own) return own.bin;
  return path.join(KIT, 'bin', 'morshed.js');
}

// A studio closes with what opened it, also when that crashed and couldn't say so.
function leaveWithHome() {
  const home = +process.env.MORSHED_HOME_PID; if (!home) return;
  const there = () => { try { process.kill(home, 0); return true; } catch (e) { return e.code === 'EPERM'; } };
  // Started by something in a studio (an agent's terminal), not by the home page: none of its business.
  if (process.ppid !== home && there()) return;
  const look = () => { if (process.ppid !== home && process.platform !== 'win32' || !there()) process.exit(0); };
  setInterval(look, 2000).unref(); look();
}

// nodeEnv: extra environment for the processes it starts with this program's
// binary (the desktop app runs them as Node with ELECTRON_RUN_AS_NODE).
function serveHome({ port = 8800, host = '127.0.0.1', log = console.log, nodeEnv = {} } = {}) {
  const studios = new Map(); // id -> { proc, port, ready }
  const ended = (proc) => proc.exitCode != null || proc.signalCode != null; // by itself, or stopped
  let over = false; // closing: a page still open asks once more, and nothing starts for it
  const closing = () => new Error('Morshed is closing');
  const start = (p) => {
    if (over) return Promise.reject(closing());
    const s = studios.get(p.id);
    if (s && (!s.proc || !ended(s.proc))) return s.ready;
    const e = { proc: null, port: 0, lines: [] };
    e.ready = (async () => {
      const at = e.port = await freePort();
      if (over) throw closing();
      const proc = e.proc = spawn(process.execPath, [morshedFor(p.path), 'editor', p.path, '--port', String(at), '--base', `/p/${p.id}`], { cwd: p.path, env: require('./oldname').both({ ...process.env, ...nodeEnv, MORSHED_HOME_URL: '/', MORSHED_HOME_PID: String(process.pid) }), stdio: ['ignore', 'pipe', 'pipe'] });
      const keep = (d) => { for (const l of String(d).split('\n')) if (l.trim()) { e.lines.push(l); if (e.lines.length > 40) e.lines.shift(); } };
      proc.stdout.on('data', keep); proc.stderr.on('data', keep);
      for (let i = 0; i < 300; i++) {
        if (over) { proc.kill(); throw closing(); }
        if (ended(proc)) throw new Error(`the studio for ${p.name || path.basename(p.path)} stopped: ${e.lines.slice(-3).join(' ') || 'no message'}`);
        if (await reachable(at)) return at;
        await new Promise((r) => setTimeout(r, 100));
      }
      proc.kill(); throw new Error('the studio took too long to start');
    })();
    e.ready.catch(() => { if (studios.get(p.id) === e) studios.delete(p.id); });
    studios.set(p.id, e);
    return e.ready;
  };
  const stop = (id) => { const s = studios.get(id); if (s) { try { s.proc.kill(); } catch (e) { /* gone */ } studios.delete(id); } };
  const stopAll = () => { over = true; for (const id of [...studios.keys()]) stop(id); };

  const json = (res, code, body) => { res.writeHead(code, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }); res.end(JSON.stringify(body)); };
  const body = (req) => new Promise((ok) => { const c = []; req.on('data', (d) => c.push(d)); req.on('end', () => { try { ok(JSON.parse(Buffer.concat(c).toString() || '{}')); } catch (e) { ok({}); } }); });
  const TYPES = { '.html': 'text/html', '.css': 'text/css', '.js': 'text/javascript', '.svg': 'image/svg+xml', '.png': 'image/png' };
  const staticFile = (res, f) => {
    if (!f.startsWith(path.join(KIT, 'editor') + path.sep) || !fs.existsSync(f)) { res.writeHead(404); return res.end('not found'); }
    res.writeHead(200, { 'Content-Type': TYPES[path.extname(f)] || 'application/octet-stream', 'Cache-Control': 'no-store' });
    fs.createReadStream(f).pipe(res);
  };
  const proxy = (req, res, at) => {
    // Our own page's requests stay the studio's own there; another site's keep their origin, and are refused.
    const own = req.headers.origin && req.headers.origin === `http://${req.headers.host}`;
    const up = http.request({ host: '127.0.0.1', port: at, method: req.method, path: req.url, headers: { ...req.headers, host: `127.0.0.1:${at}`, ...(own ? { origin: `http://127.0.0.1:${at}` } : {}) } }, (r) => { res.writeHead(r.statusCode, r.headers); r.pipe(res); });
    up.on('error', (e) => { if (!res.headersSent) { res.writeHead(502, { 'Content-Type': 'text/plain' }); res.end(`the project's studio isn't answering: ${e.message}`); } else res.destroy(); });
    req.pipe(up);
    res.on('close', () => up.destroy());
  };

  const server = http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url, 'http://x');
      const m = /^\/p\/([0-9a-f]{10})(\/.*)?$/.exec(url.pathname);
      if (m) {
        const p = get(m[1]);
        if (!p) { res.writeHead(302, { Location: '/' }); return res.end(); }
        if (!m[2]) { res.writeHead(302, { Location: `/p/${p.id}/` + url.search }); return res.end(); }
        if (!fs.existsSync(p.path)) { res.writeHead(404, { 'Content-Type': 'text/plain' }); return res.end(`${tilde(p.path)} isn't there any more`); }
        if (m[2] === '/' && req.method === 'GET') record(p.path);
        return proxy(req, res, await start(p));
      }
      if (url.pathname === '/' || url.pathname === '/index.html') {
        let html = fs.readFileSync(path.join(KIT, 'editor', 'home.html'), 'utf8');
        res.writeHead(200, { 'Content-Type': 'text/html', 'Cache-Control': 'no-store' });
        return res.end(html);
      }
      if (url.pathname.startsWith('/morshed/editor/')) return staticFile(res, path.join(KIT, 'editor', path.normalize(url.pathname.slice('/morshed/editor/'.length))));
      if (url.pathname === '/home/projects' && req.method === 'GET') {
        return json(res, 200, { projects: list().map((p) => ({ ...p, running: !!(studios.get(p.id) && studios.get(p.id).proc && !ended(studios.get(p.id).proc)) })), home: tilde(os.homedir()), suggest: tilde(path.join(os.homedir(), 'Documents')) });
      }
      if (url.pathname === '/home/projects' && req.method === 'POST') {
        const b = await body(req);
        if (b.open) {
          const dir = path.resolve(untilde(String(b.open)));
          if (!fs.existsSync(dir) || !fs.statSync(dir).isDirectory()) return json(res, 400, { error: `there's no folder at ${tilde(dir)}` });
          const k = kindOf(dir);
          if (!k) return json(res, 400, { error: `${tilde(dir)} isn't a Morshed project (no project file or settings in it). Use New project to start one there.` });
          if (k === 'files') return json(res, 400, { error: `${tilde(dir)} has several project files: keep one project per folder to open it here` });
          return json(res, 200, { id: record(dir) });
        }
        if (b.create) {
          const name = String(b.create).trim();
          if (!name || /[\/\\]/.test(name)) return json(res, 400, { error: 'give the project a name (no slashes)' });
          const dir = path.join(path.resolve(untilde(String(b.in || path.join(os.homedir(), 'Documents')))), name);
          if (fs.existsSync(dir) && fs.readdirSync(dir).length) return json(res, 400, { error: `${tilde(dir)} already exists and isn't empty: open it instead, or pick another name` });
          fs.mkdirSync(dir, { recursive: true });
          const init = require('child_process').spawnSync(process.execPath, [path.join(KIT, 'bin', 'morshed.js'), 'init', ...(b.character ? [String(b.character)] : [])], { cwd: dir, encoding: 'utf8', env: { ...process.env, ...nodeEnv } });
          if (init.status !== 0) return json(res, 500, { error: (init.stderr || init.stdout || 'setting up failed').trim().split('\n').pop() });
          return json(res, 200, { id: record(dir, { name }) });
        }
        if (b.find) {
          const dirs = find(String(b.find));
          for (const d of dirs) add(d);
          return json(res, 200, { found: dirs.length });
        }
        if (b.pin) { pin(String(b.pin), b.on !== false); return json(res, 200, { ok: true }); }
        if (b.forget) { stop(String(b.forget)); forget(String(b.forget)); return json(res, 200, { ok: true }); }
        if (b.stop) { stop(String(b.stop)); return json(res, 200, { ok: true }); }
        return json(res, 400, { error: 'unknown request' });
      }
      res.writeHead(404, { 'Content-Type': 'text/plain' }); res.end('not found');
    } catch (e) {
      if (!res.headersSent) { res.writeHead(500, { 'Content-Type': 'text/plain' }); res.end(e.message); } else res.destroy();
    }
  });
  server.listen(port, host, () => log(`morshed: your projects at http://${host}:${server.address().port}/  (Ctrl+C to stop)`));
  const end = () => { stopAll(); process.exit(0); };
  process.on('SIGINT', end); process.on('SIGTERM', end); process.on('exit', stopAll);
  server.stopAll = stopAll;
  return server;
}

module.exports = { paths, db, close, record, add, get, list, pin, forget, find, kindOf, infoOf, idOf, worthNoting, projectDirOf, morshedFor, leaveWithHome, serveHome, dirOf };
