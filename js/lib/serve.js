// A small localhost server for the demo page and the parts editor.
//
//   GET  /                      the demo page (demo/index.html), or the editor with `editor`
//   GET  /rigkit/...            rigkit's own files (runtime, demo, editor)
//   GET  /characters            editor: folders under the project with parts/layout.json
//   GET  /edit/<id>/<file>      editor: <project>/<id>/parts/<file>
//   POST /save/<id>             editor: write <id>/parts/layout.json
//   POST /svg/<id>/<part>       editor: write <id>/parts/<part>.svg (first save keeps .orig.svg)
//   GET  /parts                 studio: the parts layout editor (editor/editor.html)
//   GET  /studio/characters     studio: the config's characters
//   GET  /studio/<name>         studio: the character's art (built in memory, with
//                               its edits), pivots, poses, edits, and its .riv if any
//   POST /studio/<name>/edits/<pivots|poses>   studio: write <char>/edits/<kind>.json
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
      const draw = path.join(d, 'draw.py');
      const template = fs.existsSync(draw) && fs.readFileSync(draw, 'utf8').includes('__NAME__'); // rigkit's own starter templates
      if ((fs.existsSync(draw) && !template) || fs.existsSync(path.join(d, 'source', 'source.json'))) out.push(path.relative(root, d).split(path.sep).join('/'));
      walk(d, depth + 1);
    }
  };
  walk(root, 0);
  return out;
}

function serve({ root, out, port, page, config }) {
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
      if (p.startsWith('/studio/')) return studio(req, res, p, config, root).catch((e) => send(res, 400, e.message));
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
    if (p === '/parts') return file(res, path.join(KIT, 'editor', 'editor.html'));
    if (p.startsWith('/studio/')) return studio(req, res, p, config, root).catch((e) => send(res, 400, e.message));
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

// ---- the studio: characters from rigkit.config.js -------------------------
async function studio(req, res, p, configFile, root) {
  const { load, readRig, setupFor } = require('./config');
  const E = require('./edits');
  const rive = require('./rive');
  const svg = require('./svg');
  const { resolve, partsOf } = require('./states');
  const json = (o) => { res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }); res.end(JSON.stringify(o)); };
  if (!configFile || !fs.existsSync(configFile)) throw new Error('no rigkit.config.js in this folder: the Rig joints and Animate tabs need one (rigkit init makes it)');
  const cfg = load(configFile);
  const rel = (f) => path.relative(root, f).split(path.sep).join('/');
  if (p === '/studio/characters') {
    return json(cfg.characters.map((ch) => {
      const dir = path.dirname(ch.rig);
      return { name: ch.name, dir: rel(dir), rig: rel(ch.rig), built: fs.existsSync(ch.rig), parts: fs.existsSync(path.join(dir, 'parts', 'layout.json')) };
    }));
  }
  const m = p.match(/^\/studio\/([\w-]+)(?:\/edits\/(pivots|poses))?$/);
  const ch = m && cfg.characters.find((c) => c.name === m[1]);
  if (!ch) throw new Error('no such character');
  if (m[2]) {
    if (req.method !== 'POST') throw new Error('POST the edits');
    const body = await new Promise((ok) => { const c = []; req.on('data', (d) => c.push(d)); req.on('end', () => ok(Buffer.concat(c).toString('utf8'))); });
    const f = E.write(ch, m[2], JSON.parse(body || '{}'));
    return json({ saved: f ? rel(f) : null });
  }
  if (!fs.existsSync(ch.rig)) throw new Error(`${rel(ch.rig)} doesn't exist yet: run the character's draw.py`);
  const rig = readRig(ch);
  const setup = setupFor(cfg, ch);
  const { rml, frame } = rive.scene(rig, setup, ch);
  const art = svg.build(rig, setup, ch, frame, null);
  const R = resolve(rig, setup, ch.options);
  const raw = readRig(ch, { edits: false });
  const pivotsOf = (r) => Object.fromEntries(Object.entries(partsOf(r)).map(([k, v]) => [k, v.pivot]));
  // Which view each part is in, and the parts tree (for the joints list).
  const viewOf = {};
  const tree = {};
  for (const [v, rootNode] of Object.entries(rig.views)) {
    const walk = (n, depth) => {
      if (n.kind !== 'part') return;
      viewOf[n.name] = v;
      (tree[v] = tree[v] || []).push({ name: n.name, depth, art: n.children.some((c) => c.kind !== 'part' && !c.maskName) });
      n.children.forEach((c) => walk(c, depth + 1));
    };
    walk(rootNode, 0);
  }
  const riv = path.join(cfg.out, `${ch.name}.riv`);
  const riveUrl = fs.existsSync(riv) && riv.startsWith(root + path.sep) ? '/' + rel(riv) : null;
  return json({
    name: ch.name,
    art,
    pivots: pivotsOf(rig),
    drawnPivots: pivotsOf(raw),
    views: Object.keys(rig.views),
    viewOf,
    tree,
    states: R.states.map((s) => ({ name: s.name, frames: s.entry.frames, loop: s.entry.loop, view: (setup.states[s.name] || {}).view || null, parts: s.entry.parts })),
    edits: { pivots: E.read(ch, 'pivots'), poses: E.read(ch, 'poses'), dir: rel(E.dirOf(ch)) },
    newStates: Object.keys(setup.states).filter((s) => !(s in setupFor(cfg, ch, { edits: false }).states)),
    riv: riveUrl,
    scene: 'sha256:' + require('crypto').createHash('sha256').update(rml).digest('hex'),
  });
}

module.exports = { serve, findParts, findSources };
