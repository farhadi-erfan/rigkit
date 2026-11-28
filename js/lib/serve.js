// A small localhost server for the demo page and the parts editor.
//
//   GET  /                      the demo page (demo/index.html), or the editor with `editor`
//   GET  /rigkit/...            rigkit's own files (runtime, demo, editor)
//   GET  /characters            editor: folders under the project with parts/layout.json
//   GET  /edit/<id>/<file>      editor: <project>/<id>/parts/<file>
//   POST /save/<id>             editor: write <id>/parts/layout.json
//   POST /svg/<id>/<part>       editor: write <id>/parts/<part>.svg (first save keeps .orig.svg)
//   GET  /built                 demo: the characters in the build folder
//   GET  /<anything else>       the project's files
// Listens on 127.0.0.1 only.
'use strict';
const fs = require('fs');
const http = require('http');
const path = require('path');

const KIT = path.join(__dirname, '..', '..');
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.riv': 'application/octet-stream', '.css': 'text/css', '.wasm': 'application/wasm' };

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

function serve({ root, out, port, page }) {
  const send = (res, code, body, type = 'text/plain') => {
    res.writeHead(code, { 'Content-Type': type, 'Cache-Control': 'no-store' });
    res.end(body);
  };
  const file = (res, p) => {
    if (!p || !fs.existsSync(p) || !fs.statSync(p).isFile()) return send(res, 404, 'not found');
    send(res, 200, fs.readFileSync(p), TYPES[path.extname(p)] || 'application/octet-stream');
  };
  const body = (req) => new Promise((ok) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => ok(Buffer.concat(chunks).toString('utf8')));
  });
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
      return send(res, 404, 'not found');
    }
    if (p === '/') return file(res, path.join(KIT, page));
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
      const list = names.map((n) => ({ name: n, art: `/${rel}/${n}.rigkit.js`, riv: fs.existsSync(path.join(out, n + '.riv')) ? `/${rel}/${n}.riv` : null }));
      return send(res, 200, JSON.stringify(list), 'application/json');
    }
    return file(res, inside(root, decodeURIComponent(p.slice(1))));
  });
  server.listen(port, '127.0.0.1', () => console.log(`rigkit: http://127.0.0.1:${port}/  (Ctrl+C to stop)`));
  return server;
}

module.exports = { serve, findParts };
