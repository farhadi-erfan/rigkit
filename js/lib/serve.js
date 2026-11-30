// A small localhost server for the demo page and the parts editor.
//
//   GET  /                      the demo page (demo/index.html), or the editor with `editor`
//   GET  /rigkit/...            rigkit's own files (runtime, demo, editor)
//   GET  /characters            editor: folders under the project with parts/layout.json
//   GET  /edit/<id>/<file>      editor: <project>/<id>/parts/<file>
//   POST /save/<id>             editor: write <id>/parts/layout.json
//   POST /svg/<id>/<part>       editor: write <id>/parts/<part>.svg (first save keeps .orig.svg)
//   GET  /source                editor: the Source page (reference artwork)
//   GET  /source-dirs           editor: folders under the project with a draw.py or source/
//   GET  /source/<id>           editor: <id>/source/source.json (+ whether a generator is set)
//   POST /source/<id>/<step>    editor: import (raw file, ?name=), frame, generate, choose, use (JSON)
//   GET  /built                 demo: the characters in the build folder
//   GET  /<anything else>       the project's files
// Listens on 127.0.0.1 only.
'use strict';
const fs = require('fs');
const http = require('http');
const path = require('path');

const source = require('./source');

const KIT = path.join(__dirname, '..', '..');
const TYPES = { '.mp4': 'video/mp4', '.mov': 'video/quicktime', '.webm': 'video/webm', '.m4v': 'video/mp4', '.webp': 'image/webp', '.gif': 'image/gif', '.jpeg': 'image/jpeg', '.html': 'text/html', '.js': 'text/javascript', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.riv': 'application/octet-stream', '.css': 'text/css', '.wasm': 'application/wasm' };

function inside(root, rel) {
  const p = path.resolve(root, '.' + path.sep + rel);
  return p === root || p.startsWith(root + path.sep) ? p : null;
}

function findParts(root) {
  const out = [];
  const walk = (dir, depth) => {
    if (depth > 4) return;
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      if (!e.isDirectory() || e.name.startsWith('.') || e.name === 'node_modules') continue;
      const d = path.join(dir, e.name);
      if (e.name === 'parts' && fs.existsSync(path.join(d, 'layout.json'))) out.push(path.relative(root, dir).split(path.sep).join('/'));
      else walk(d, depth + 1);
    }
  };
  walk(root, 0);
  return out;
}

// Folders that hold a character (a draw.py) or its source record.
function findSources(root) {
  const out = [];
  const walk = (dir, depth) => {
    if (depth > 4) return;
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      if (!e.isDirectory() || e.name.startsWith('.') || ['node_modules', 'parts', 'source', 'build', 'rigkit-build'].includes(e.name)) continue;
      const d = path.join(dir, e.name);
      if (fs.existsSync(path.join(d, 'draw.py')) || fs.existsSync(path.join(d, 'source', 'source.json'))) out.push(path.relative(root, d).split(path.sep).join('/'));
      walk(d, depth + 1);
    }
  };
  walk(root, 0);
  return out;
}

function serve({ root, out, port, page }) {
  const send = (res, code, body, type = 'text/plain') => {
    res.writeHead(code, { 'Content-Type': type, 'Cache-Control': 'no-store' });
    res.end(body);
  };
  const file = (res, p, req) => {
    if (!p || !fs.existsSync(p) || !fs.statSync(p).isFile()) return send(res, 404, 'not found');
    const type = TYPES[path.extname(p).toLowerCase()] || 'application/octet-stream';
    const size = fs.statSync(p).size;
    const m = req && /^bytes=(\d*)-(\d*)$/.exec(req.headers.range || '');
    if (m) { // ranges, so a <video> can seek
      const start = m[1] ? +m[1] : Math.max(0, size - +m[2]);
      const end = m[1] && m[2] ? Math.min(+m[2], size - 1) : size - 1;
      if (start >= size || start > end) { res.writeHead(416, { 'Content-Range': `bytes */${size}` }); return res.end(); }
      res.writeHead(206, { 'Content-Type': type, 'Content-Range': `bytes ${start}-${end}/${size}`, 'Accept-Ranges': 'bytes', 'Content-Length': end - start + 1, 'Cache-Control': 'no-store' });
      return fs.createReadStream(p, { start, end }).pipe(res);
    }
    res.writeHead(200, { 'Content-Type': type, 'Accept-Ranges': 'bytes', 'Content-Length': size, 'Cache-Control': 'no-store' });
    fs.createReadStream(p).pipe(res);
  };
  const raw = (req) => new Promise((ok) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => ok(Buffer.concat(chunks)));
  });
  const body = async (req) => (await raw(req)).toString('utf8');
  const sourceDir = (id) => {
    const d = inside(root, decodeURIComponent(id));
    return d && d !== root && fs.existsSync(d) && fs.statSync(d).isDirectory() ? d : null;
  };
  // The page sees which providers are ready, never a key.
  const state = (d) => {
    const G = require('./generate');
    const conf = source.generator(d);
    G.loadEnv(conf.root);
    const configured = conf.command ? (G.PROVIDERS[conf.command] ? conf.command : 'command') : null;
    return { ...source.read(d), generator: !!conf.command, configured, providers: G.available() };
  };
  const partsDir = (id) => {
    const d = inside(root, decodeURIComponent(id));
    return d && fs.existsSync(path.join(d, 'parts', 'layout.json')) ? path.join(d, 'parts') : null;
  };

  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://x');
    const p = url.pathname;
    if (req.method === 'POST') {
      let m = p.match(/^\/save\/([^/]+)$/);
      if (m) {
        const d = partsDir(m[1]);
        if (!d) return send(res, 404, 'no such character');
        let layout;
        try {
          layout = JSON.parse(await body(req));
          if (!Array.isArray(layout)) throw new Error();
        } catch (e) {
          return send(res, 400, 'expected a JSON list');
        }
        fs.writeFileSync(path.join(d, 'layout.json'), JSON.stringify(layout, null, 0));
        return send(res, 200, 'saved');
      }
      m = p.match(/^\/svg\/([^/]+)\/([a-zA-Z0-9_-]+)$/);
      if (m) {
        const d = partsDir(m[1]);
        if (!d) return send(res, 404, 'no such character');
        const svg = await body(req);
        if (!svg.trimStart().startsWith('<svg') || /<script/i.test(svg)) return send(res, 400, 'expected an SVG document');
        const f = path.join(d, m[2] + '.svg');
        const orig = path.join(d, m[2] + '.orig.svg');
        if (fs.existsSync(f) && !fs.existsSync(orig)) fs.renameSync(f, orig);
        fs.writeFileSync(f, svg);
        return send(res, 200, 'saved');
      }
      m = p.match(/^\/source\/([^/]+)\/(import|frame|generate|choose|use)$/);
      if (m) {
        const d = sourceDir(m[1]);
        if (!d) return send(res, 404, 'no such folder');
        try {
          if (m[2] === 'import') {
            const name = path.basename(url.searchParams.get('name') || '');
            if (!name) return send(res, 400, 'give ?name=<file name>');
            const tmp = path.join(require('os').tmpdir(), `rigkit-${process.pid}-${Date.now()}-${name.replace(/[^\w.-]/g, '_')}`);
            fs.writeFileSync(tmp, await raw(req));
            try { source.importMedia(d, tmp, name); } finally { fs.rmSync(tmp, { force: true }); }
          } else {
            const a = JSON.parse((await body(req)) || '{}');
            if (m[2] === 'frame') source.pickFrame(d, { index: a.index, time: a.time });
            if (m[2] === 'generate') {
              const provider = a.provider && a.provider !== 'command' ? String(a.provider) : undefined;
              await source.generate(d, { prompt: a.prompt, count: Math.max(1, Math.min(8, +a.count || 2)), reference: a.reference || null, provider, model: a.model || undefined, turnaround: a.turnaround || undefined });
            }
            if (m[2] === 'choose') source.choose(d, a.pick);
            if (m[2] === 'use') source.use(d, { view: a.view || 'front', stage: a.stage || [700, 1000], column: Array.isArray(a.column) ? a.column.map(Number) : null });
          }
          return send(res, 200, JSON.stringify(state(d)), 'application/json');
        } catch (e) {
          return send(res, 400, e.message);
        }
      }
      return send(res, 404, 'not found');
    }
    if (p === '/') return file(res, path.join(KIT, page));
    if (p === '/source') return file(res, path.join(KIT, 'editor', 'source.html'));
    if (p === '/source-dirs') return send(res, 200, JSON.stringify(findSources(root)), 'application/json');
    let s = p.match(/^\/source\/([^/]+)$/);
    if (s) {
      const d = sourceDir(s[1]);
      return d ? send(res, 200, JSON.stringify(state(d)), 'application/json') : send(res, 404, 'no such folder');
    }
    if (p.startsWith('/rigkit/')) return file(res, inside(KIT, p.slice('/rigkit/'.length)));
    if (p === '/characters') return send(res, 200, JSON.stringify(findParts(root)), 'application/json');
    let m = p.match(/^\/edit\/([^/]+)\/(.+)$/);
    if (m) {
      const d = inside(root, decodeURIComponent(m[1]));
      return file(res, d && inside(path.join(d, 'parts'), decodeURIComponent(m[2])));
    }
    if (p === '/built') {
      const names = fs.existsSync(out) ? fs.readdirSync(out).filter((f) => f.endsWith('.rigkit.js')).map((f) => f.replace(/\.rigkit\.js$/, '')) : [];
      const rel = path.relative(root, out).split(path.sep).join('/');
      const stampOf = (n) => { try { return JSON.parse(fs.readFileSync(path.join(out, n + '.riv.json'), 'utf8')); } catch (e) { return null; } };
      const list = names.map((n) => ({ name: n, art: `/${rel}/${n}.rigkit.js`, riv: fs.existsSync(path.join(out, n + '.riv')) ? `/${rel}/${n}.riv` : null, stamp: stampOf(n) }));
      return send(res, 200, JSON.stringify(list), 'application/json');
    }
    return file(res, inside(root, decodeURIComponent(p.slice(1))), req);
  });
  server.listen(port, '127.0.0.1', () => console.log(`rigkit: http://127.0.0.1:${port}/  (Ctrl+C to stop)`));
  return server;
}

module.exports = { serve, findParts, findSources };
