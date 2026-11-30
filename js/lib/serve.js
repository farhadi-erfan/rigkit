// A small localhost server for the demo page and the parts editor.
//
//   GET  /                      the demo page (demo/index.html), or the editor with `editor`
//   GET  /rigkit/...            rigkit's own files (runtime, demo, editor)
//   GET  /characters            editor: folders under the project with parts/layout.json
//   GET  /edit/<id>/<file>      editor: <project>/<id>/parts/<file>
//   GET  /edit/<id>/layout.json editor: draw.py's parts/layout.json with <id>/edits/parts.json on top
//   POST /save/<id>             editor: the layout's changes -> <id>/edits/parts.json (parts/ untouched)
//   POST /svg/<id>/<part>       editor: a part's edited shapes -> <id>/edits/parts/<part>.svg (?from=<part> for a split)
//   GET  /parts                 studio: the parts layout editor (editor/editor.html)
//   GET  /studio/characters     studio: the config's characters
//   GET  /studio/<name>         studio: the character's art (built in memory, with
//                               its edits), pivots, poses, edits, and its .riv if any
//   POST /studio/<name>/edits/<pivots|poses>   studio: write <char>/edits/<kind>.json
//   GET  /studio/status         studio: every character's outputs up to date? (rigkit check)
//   POST /studio/run            studio: run one of rigkit's steps (build, rive, draw, init; nothing else)
//   GET  /studio/job/<n>        studio: that run's log and exit code
//   GET  /studio/rive-status    studio: is the Rive CLI installed and signed in?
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
const PE = require('./partedits');

// A part SVG's box size (viewBox w, h), as draw.py --parts wrote it.
function sizeOf(partsDir, file) {
  try {
    const t = fs.readFileSync(path.join(partsDir, file + '.svg'), 'utf8');
    const vb = (t.match(/viewBox="([^"]+)"/) || [])[1].split(/[\s,]+/).map(Number);
    return [vb[2], vb[3]];
  } catch (e) {
    return [0, 0];
  }
}
const norm = (s) => s.replace(/\s+/g, ' ').replace(/ class="[^"]*"/g, '').trim();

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

let ENV_FILES = [];
function serve({ root, out, port, page, config, env = [], provider, model, chatProvider, chatModel }) {
  // The project's API for the studio: its .env, `env:` in the config, --env files.
  const G = require('./generate');
  const cfgDir = config ? path.dirname(config) : root;
  let cfgEnv = [];
  try { if (config && fs.existsSync(config)) { delete require.cache[config]; cfgEnv = [].concat(require(config).env || []).map((e) => path.resolve(cfgDir, e)); } } catch (e) { /* the studio reports config errors itself */ }
  ENV_FILES = [...env.map((e) => path.resolve(e)), ...cfgEnv, path.join(cfgDir, '.env')].filter((f) => fs.existsSync(f));
  for (const f of ENV_FILES) G.loadEnvFile(f);
  if (provider) process.env.RIGKIT_GENERATE = provider;
  if (model) { const p = G.PROVIDERS[provider || 'openai']; if (p && p.model) process.env[p.model] = model; }
  if (chatProvider) process.env.RIGKIT_CHAT = chatProvider;
  if (chatModel) process.env.RIGKIT_CHAT_MODEL = chatModel;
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

  // The Layers panel: the character's parts as a tree per view (final names,
  // the editor's files for each), and renaming a part. -> handled?
  async function layersRoute(p, req, res) {
    const m = p.match(/^\/edit\/([^/]+)\/(layers\.json|rename)$/);
    if (!m) return false;
    {
      // The Layers panel: the character's parts as a tree per view (final
      // names, the editor's files for each), and renaming a part.
      const d = inside(root, decodeURIComponent(m[1]));
      try {
        const { load, setupFor } = require('./config');
        const cfg = config && fs.existsSync(config) ? load(config) : null;
        const ch = cfg && d && cfg.characters.find((c) => path.resolve(path.dirname(c.rig)) === path.resolve(d));
        if (!ch) { send(res, 404, 'this character isn\'t in rigkit.config.js: add it to rename parts'); return true; }
        const N = require('./names');
        if (m[2] === 'rename') {
          if (req.method !== 'POST') { send(res, 400, 'POST it'); return true; }
          const a = JSON.parse((await body(req)) || '{}');
          { send(res, 200, JSON.stringify(N.rename(cfg, ch, String(a.from || ''), a.to)), 'application/json'); return true; }
        }
        const raw = JSON.parse(fs.readFileSync(ch.rig, 'utf8'));
        const withParts = PE.apply(raw, d, () => {});
        const map = N.read(d);
        const pe = PE.read(d);
        const runs = PE.runsOf(withParts);
        const filesOf = {};
        for (const [f, r] of runs) (filesOf[r.node.name] = filesOf[r.node.name] || []).push(f);
        const sw = setupFor(cfg, ch).switches || {};
        const optOf = {};
        for (const [g, def] of Object.entries(sw)) for (const [o, ps] of Object.entries(def.options || {})) for (const p of ps) optOf[p] = { group: g, option: o, def: def.default };
        const tree = (n) => n.kind !== 'part' ? null : {
          name: map[n.name] || n.name, orig: n.name, files: filesOf[n.name] || [],
          studio: !!(pe.parts[n.name] && (pe.parts[n.name].split || pe.parts[n.name].add)),
          ...(optOf[map[n.name] || n.name] ? { expr: optOf[map[n.name] || n.name] } : {}),
          children: n.children.map(tree).filter(Boolean),
        };
        const views = {};
        for (const [v, root2] of Object.entries(withParts.views)) views[v] = tree(root2);
        { send(res, 200, JSON.stringify({ character: ch.name, views, renamed: map }), 'application/json'); return true; }
      } catch (e) { { send(res, 400, e.message); return true; } }
    }
  }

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
        // parts/layout.json stays what draw.py --parts wrote; the editor's
        // changes go to edits/parts.json, which rigkit build merges in.
        const charDir = path.dirname(d);
        const fresh = JSON.parse(fs.readFileSync(path.join(d, 'layout.json'), 'utf8'));
        const pe = PE.record(fresh, layout, PE.read(charDir), (f) => sizeOf(d, f));
        const out = PE.write(charDir, pe);
        return send(res, 200, out ? `saved to ${path.relative(root, out)}` : 'saved (no changes from draw.py)');
      }
      m = p.match(/^\/svg\/([^/]+)\/([a-zA-Z0-9_-]+)$/);
      if (m) {
        const d = partsDir(m[1]);
        if (!d) return send(res, 404, 'no such character');
        const svg = await body(req);
        if (!svg.trimStart().startsWith('<svg') || /<script/i.test(svg)) return send(res, 400, 'expected an SVG document');
        // The part's edited shapes go to edits/parts/<part>.svg (parts/ keeps
        // draw.py's); the same shapes as draw.py's mean no edit.
        const charDir = path.dirname(d);
        const pe = PE.read(charDir);
        const file = m[2];
        const drawn = path.join(d, file + '.svg');
        const f = PE.svgOf(charDir, file);
        const same = fs.existsSync(drawn) && norm(fs.readFileSync(drawn, 'utf8')) === norm(svg);
        if (same) {
          fs.rmSync(f, { force: true });
          if (pe.parts[file]) { delete pe.parts[file].shapes; if (!pe.parts[file].layout && !pe.parts[file].split) delete pe.parts[file]; }
        } else {
          fs.mkdirSync(path.dirname(f), { recursive: true });
          fs.writeFileSync(f, svg);
          const from = url.searchParams.get('from');
          const e = (pe.parts[file] = pe.parts[file] || {});
          e.shapes = true;
          if (!fs.existsSync(drawn) && from && !e.split) {
            // Split off another part: a child of that part, turning about the
            // middle of its own shapes, placed where that part is.
            const fresh = JSON.parse(fs.readFileSync(path.join(d, 'layout.json'), 'utf8'));
            const o = fresh.find((x) => x[0].split('|').pop() === from);
            e.split = from;
            const piv = PE.pivotOfPaths(PE.pathTags(svg));
            if (piv) e.pivot = piv;
            if (o) e.base = [o[1], o[2], ...sizeOf(d, from)];
          }
        }
        PE.write(charDir, pe);
        return send(res, 200, 'saved');
      }
      if (p.startsWith('/studio/')) return studio(req, res, p, config, root).catch((e) => send(res, 400, e.message));
      m = p.match(/^\/source\/([^/]+)\/(import|import-url|frame|generate|choose|use)$/);
      if (m) {
        const d = sourceDir(m[1]);
        if (!d) return send(res, 404, 'no such folder');
        try {
          if (m[2] === 'import-url') {
            const a = JSON.parse((await body(req)) || '{}');
            const r = await source.importUrl(d, a.url);
            return send(res, 200, JSON.stringify({ ...state(d), note: r.note }), 'application/json');
          }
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
      if (await layersRoute(p, req, res)) return;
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
    if (await layersRoute(p, req, res)) return;
    let m = p.match(/^\/edit\/([^/]+)\/(.+)$/);
    if (m) {
      const d = inside(root, decodeURIComponent(m[1]));
      const partsD = d && path.join(d, 'parts');
      const name = decodeURIComponent(m[2]);
      // The editor sees draw.py's parts with the edits on top.
      if (d && name === 'layout.json' && fs.existsSync(path.join(partsD, 'layout.json'))) {
        const fresh = JSON.parse(fs.readFileSync(path.join(partsD, 'layout.json'), 'utf8'));
        const { layout, warnings } = PE.merge(fresh, PE.read(d));
        res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', 'X-Rigkit-Warnings': encodeURIComponent(warnings.join('\n')) });
        return res.end(JSON.stringify(layout));
      }
      const svgM = name.match(/^([a-zA-Z0-9_-]+)\.svg$/);
      if (d && svgM && fs.existsSync(PE.svgOf(d, svgM[1]))) return file(res, PE.svgOf(d, svgM[1]));
      return file(res, d && inside(partsD, name));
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
const JOBS = new Map();
let JOB_ID = 0;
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
  // ---- project steps, as buttons: an allow-list of rigkit's own commands ----
  if (p === '/studio/status') {
    const stamp = require('./stamp');
    // Every output, per character and for the project (as rigkit check sees them).
    const names = new Set(cfg.characters.map((c) => c.name));
    const rows = [...stamp.check(cfg), ...require('./checks').extraRows(cfg)];
    const per = {};
    const project = [];
    for (const r of rows) {
      const k = r.character || (names.has(r.name) ? r.name : null);
      const c = k && cfg.characters.find((x) => x.name === k);
      const what = !c ? r.name : r.behavior ? 'behavior' : /renames$/.test(r.name) ? 'renames' : /\.riv$/.test(r.riv) ? (r.riv === c.riv ? 'Rive (app)' : 'Rive export') : r.riv === c.art ? 'app copy' : r.riv === c.rig ? 'rig' : 'art';
      const row = { what, file: rel(r.riv), problem: r.problem || null, note: r.note || null };
      if (!k) { project.push(row); continue; }
      (per[k] = per[k] || { ok: true, problems: [], notes: [], rows: [] });
      per[k].rows.push(row);
      if (r.problem) { per[k].ok = false; per[k].problems.push(`${rel(r.riv)}: ${r.problem}`); }
      if (r.note) per[k].notes.push(`${rel(r.riv)}: ${r.note}`);
    }
    return json({ characters: per, project, projectOk: project.every((r) => !r.problem), running: [...JOBS.values()].filter((j) => !j.done).map((j) => j.label) });
  }
  if (p === '/studio/rive-status') return json(rive.status());
  let jm = p.match(/^\/studio\/job\/(\d+)$/);
  if (jm) {
    const j = JOBS.get(+jm[1]);
    if (!j) throw new Error('no such job');
    return json({ label: j.label, done: j.done, code: j.code, log: j.log.join('') });
  }
  if (p === '/studio/run') {
    if (req.method !== 'POST') throw new Error('POST a step');
    const a = JSON.parse((await new Promise((ok) => { const c = []; req.on('data', (d) => c.push(d)); req.on('end', () => ok(Buffer.concat(c).toString('utf8'))); })) || '{}');
    const kit = path.join(__dirname, '..', '..', 'bin', 'rigkit.js');
    const cfgDir = path.dirname(configFile);
    const char = a.character && cfg.characters.find((c) => c.name === a.character);
    if (a.character && !char) throw new Error('no such character');
    const drawPy = char && path.join(path.dirname(char.rig), 'draw.py');
    let cmd, args, label;
    if (a.step === 'build') { cmd = process.execPath; args = [kit, 'build', '--config', configFile, ...(char ? ['--only', char.name] : [])]; label = `Build ${char ? char.name : 'all'}`; }
    else if (a.step === 'rive') { cmd = process.execPath; args = [kit, 'build', '--rive', '--config', configFile, ...(char ? ['--only', char.name] : [])]; label = `Export Rive ${char ? char.name : 'all'}`; }
    else if (a.step === 'draw') {
      if (!char || !fs.existsSync(drawPy)) throw new Error('this character has no draw.py next to its rig.json');
      const flags = (a.flags || []).filter((f) => ['--parts', '--preview', '--turn'].includes(f));
      cmd = 'python3'; args = [drawPy, ...flags]; label = `draw.py ${flags.join(' ')}`.trim() + ` (${char.name})`;
    } else if (a.step === 'init') {
      const name = String(a.name || '').toLowerCase();
      if (!/^[a-z][a-z0-9-]{0,40}$/.test(name)) throw new Error('a name of lowercase letters, digits and -');
      if (fs.existsSync(path.join(cfgDir, 'characters', name))) throw new Error(`characters/${name} exists already`);
      cmd = process.execPath; args = [kit, 'init', name, ...(a.topdown ? ['--topdown'] : [])]; label = `New character ${name}`;
    } else throw new Error('unknown step (build, rive, draw, init)');
    const id = ++JOB_ID;
    const shown = cmd === process.execPath ? ['rigkit', ...args.slice(1)] : [path.basename(cmd), ...args];
    const job = { label, log: [`$ ${shown.map((x) => (x.includes(path.sep) ? path.relative(cfgDir, x) : x)).join(' ')}\n`], done: false, code: null };
    JOBS.set(id, job);
    const { spawn } = require('child_process');
    const child = spawn(cmd, args, { cwd: cfgDir, env: { ...process.env, FORCE_COLOR: '0' } });
    child.stdout.on('data', (d) => job.log.push(d.toString()));
    child.stderr.on('data', (d) => job.log.push(d.toString()));
    child.on('error', (e) => { job.log.push(`\n${e.message}\n`); job.done = true; job.code = -1; });
    child.on('close', (code) => {
      job.done = true; job.code = code;
      // A new character gets its first rig, so the studio can show it.
      if (a.step === 'init' && code === 0) {
        const py = path.join(cfgDir, 'characters', String(a.name).toLowerCase(), 'draw.py');
        const r = require('child_process').spawnSync('python3', [py, '--parts'], { cwd: cfgDir, encoding: 'utf8' });
        job.log.push(r.stdout || '', r.stderr || '');
      }
    });
    return json({ job: id, label });
  }
  if (p.startsWith('/studio/previews/')) {
    const char = cfg.characters.find((c) => c.name === p.split('/').pop());
    if (!char) throw new Error('no such character');
    const dir = path.dirname(char.rig);
    const pngs = fs.readdirSync(dir).filter((f) => /^preview-.*\.png$/.test(f)).sort();
    return json(pngs.map((f) => ({ name: f, url: '/' + rel(path.join(dir, f)), at: fs.statSync(path.join(dir, f)).mtimeMs })));
  }
  if (p === '/studio/characters') {
    return json(cfg.characters.map((ch) => {
      const dir = path.dirname(ch.rig);
      return { name: ch.name, dir: rel(dir), rig: rel(ch.rig), built: fs.existsSync(ch.rig), parts: fs.existsSync(path.join(dir, 'parts', 'layout.json')), draw: fs.existsSync(path.join(dir, 'draw.py')) };
    }));
  }
  const readBody = () => new Promise((ok) => { const c = []; req.on('data', (d) => c.push(d)); req.on('end', () => ok(Buffer.concat(c).toString('utf8'))); });
  // Which AI the studio uses (never the keys).
  if (p === '/studio/ai') {
    const A = require('./assistant');
    const G = require('./generate');
    const conf = source.generator(path.dirname(configFile));
    const gp = conf.command && G.PROVIDERS[conf.command];
    return json({
      chat: A.settings(cfg.chat),
      generate: conf.command ? (gp ? { provider: conf.command, model: (G.available().find((x) => x.name === conf.command) || {}).model, ready: !gp.key || !!process.env[gp.key], needs: gp.key } : { command: true }) : null,
      env: (ENV_FILES || []).map((f) => (f.startsWith(root + path.sep) ? rel(f) : f.replace(require('os').homedir(), '~'))), // where the keys come from (file names only)
    });
  }
  // ---- Behavior: the project's behavior files (state machines), the tab's data ----
  if (p === '/studio/behavior' || p === '/studio/behavior/save' || p === '/studio/behavior/assist') {
    const BH = require('./behavior');
    const ctx = BH.context(cfg);
    const sp = BH.spec(cfg);
    const entries = BH.files(cfg);
    if (p === '/studio/behavior') {
      return json({
        files: entries.map((e) => {
          let doc = null, error = null;
          try { doc = e.exists ? BH.read(e) : BH.blank(e); } catch (err) { error = err.message; }
          return { id: e.id, name: e.name, project: e.project, exists: e.exists, file: rel(e.file), actors: e.actors, doc, error, problems: doc ? BH.validate(doc, ctx) : null };
        }),
        actions: sp.actions, events: sp.events, eventDocs: sp.eventDocs, vars: sp.vars, states: ctx.states,
        characters: cfg.characters.map((c) => c.name),
      });
    }
    if (req.method !== 'POST') throw new Error('POST it');
    const a = JSON.parse((await readBody()) || '{}');
    const e = entries.find((x) => x.id === a.id);
    if (!e) throw new Error('no such behavior file');
    if (p === '/studio/behavior/save') {
      const doc = a.doc;
      if (!doc || typeof doc !== 'object' || doc['rigkit-behavior'] !== 1 || typeof doc.nodes !== 'object') throw new Error('not a behavior (rigkit-behavior 1 with nodes)');
      fs.mkdirSync(path.dirname(e.file), { recursive: true });
      fs.writeFileSync(e.file, JSON.stringify(doc, null, 1) + '\n');
      return json({ saved: rel(e.file), problems: BH.validate(doc, ctx) });
    }
    const A = require('./assistant');
    const BA = require('./behaviorassist');
    const set = A.settings(cfg.chat);
    const doc = a.doc || BH.read(e);
    const answer = await A.ask(set, BA.prompt(ctx, doc, String(a.message || '').slice(0, 2000), (a.history || []).slice(-8)), BA.schema(), 'rigkit_behavior');
    const norm = BA.normalize(answer, doc, ctx);
    return json({ ...norm, by: set.label });
  }
  const m = p.match(/^\/studio\/([\w-]+)(?:\/(edits\/(?:pivots|poses|inputs)|assist|preview|parts-assist|partset))?$/);
  const ch = m && cfg.characters.find((c) => c.name === m[1]);
  if (!ch) throw new Error('no such character');
  if (m[2] && m[2].startsWith('edits/')) {
    if (req.method !== 'POST') throw new Error('POST the edits');
    const f = E.write(ch, m[2].slice(6), JSON.parse((await readBody()) || '{}'));
    return json({ saved: f ? rel(f) : null });
  }
  if (!fs.existsSync(ch.rig)) throw new Error(`${rel(ch.rig)} doesn't exist yet: run the character's draw.py`);
  // ---- Parts: the assistant, and the whole parts-edit set (apply / undo) ----
  const PA = require('./partassist');
  const charDir = path.dirname(ch.rig);
  if (m[2] === 'partset') {
    if (req.method !== 'POST') return json(PA.snapshot(charDir));
    const a = JSON.parse((await readBody()) || '{}');
    PA.writeSet(charDir, a.set || {}, { replaceSvgs: !!a.replace });
    return json({ saved: true });
  }
  if (m[2] === 'parts-assist') {
    if (req.method !== 'POST') throw new Error('POST it');
    const a = JSON.parse((await readBody()) || '{}');
    const A = require('./assistant');
    const set = A.settings(cfg.chat);
    const setupNow = setupFor(cfg, ch);
    const { ctx, image, state } = PA.context(charDir, ch, readRig(ch), a.view, setupNow);
    const answer = await A.ask(set, A.partsPrompt(ctx, String(a.message || '').slice(0, 2000), (a.history || []).slice(-8)), A.partsSchema(), 'rigkit_parts', image);
    const norm = A.partsNormalize(answer, ctx);
    const prop = PA.propose(norm, charDir, state, setupNow);
    return json({ reply: norm.reply, notes: norm.notes, summary: prop.summary, set: prop.set, preview: prop.preview, view: state.view, by: set.label, image: !!image });
  }
  // A proposal (poses / inputs edits on top of the saved ones), unsaved: the
  // preview and the assistant's view of the character.
  let proposal = null;
  let ask = null;
  if (m[2] === 'preview' || m[2] === 'assist') {
    if (req.method !== 'POST') throw new Error('POST it');
    const a = JSON.parse((await readBody()) || '{}');
    if (m[2] === 'preview') proposal = { poses: a.poses || {}, inputs: a.inputs || {} };
    else ask = a;
  }
  const rig = readRig(ch);
  let setup = setupFor(cfg, ch);
  if (proposal) {
    E.validate('poses', proposal.poses);
    E.validate('inputs', proposal.inputs);
    setup = E.applyInputs(E.applyPoses(setup, proposal.poses), proposal.inputs);
  }
  const { rml, frame } = rive.scene(rig, setup, ch);
  const art = svg.build(rig, setup, ch, frame, null);
  const R = resolve(rig, setup, ch.options);
  const raw = readRig(ch, { edits: false });
  const pivotsOf = (r) => Object.fromEntries(Object.entries(partsOf(r)).map(([k, v]) => [k, v.pivot]));
  // Which view each part is in, and the parts tree (for the joints list).
  const viewOf = {};
  const tree = {};
  const pv = pivotsOf(rig);
  for (const [v, rootNode] of Object.entries(rig.views)) {
    const walk = (n, depth) => {
      if (n.kind !== 'part') return;
      viewOf[n.name] = v;
      (tree[v] = tree[v] || []).push({ name: n.name, depth, art: n.children.some((c) => c.kind !== 'part' && !c.maskName) });
      n.children.forEach((c) => walk(c, depth + 1));
    };
    walk(rootNode, 0);
  }
  const states = R.states.map((s) => ({ name: s.name, frames: s.entry.frames, loop: s.entry.loop, view: (setup.states[s.name] || {}).view || null, parts: s.entry.parts }));
  if (ask) {
    // The assistant: the character as it is, the user's message, one paid call.
    const A = require('./assistant');
    const set = A.settings(cfg.chat);
    const st = states.find((s) => s.name === ask.state) || states[0];
    const switches = Object.entries(setup.switches || {}).map(([name, d]) => ({ name, options: Object.keys(d.options) }));
    const ins = Object.entries(R.inputs).map(([name, d]) => ({ name, kind: d.views ? 'views' : d.blend ? 'blend' : 'toggle', from: d.blend && d.blend.from, to: d.blend && d.blend.to }));
    const ctx = { name: ch.name, box: rig.box, anchor: setup.anchor, tree: Object.fromEntries(Object.entries(tree).map(([v, l]) => [v, l.filter((n) => n.depth > 0).map((n) => ({ ...n, pivot: pv[n.name] }))])), states, state: st, switches, inputs: ins, views: Object.keys(rig.views) };
    const prompt = A.animPrompt(ctx, String(ask.message || '').slice(0, 2000), (ask.history || []).slice(-8));
    const answer = await A.ask(set, prompt, A.animSchema());
    const out = A.animNormalize(answer, ctx);
    return json({ ...out, by: set.label });
  }
  const riv = path.join(cfg.out, `${ch.name}.riv`);
  const riveUrl = fs.existsSync(riv) && riv.startsWith(root + path.sep) ? '/' + rel(riv) : null;
  return json({
    name: ch.name,
    art,
    pivots: pv,
    drawnPivots: pivotsOf(raw),
    views: Object.keys(rig.views),
    viewOf,
    tree,
    states,
    switches: Object.entries(setup.switches || {}).map(([name, d]) => ({ name, options: Object.keys(d.options), byState: Object.fromEntries(R.names.map((n) => [n, (setup.states[n] || {})[name] || d.default])) })),
    edits: { pivots: E.read(ch, 'pivots'), poses: E.read(ch, 'poses'), inputs: E.read(ch, 'inputs'), dir: rel(E.dirOf(ch)) },
    newStates: Object.keys(setup.states).filter((s) => !(s in setupFor(cfg, ch, { edits: false }).states)),
    riv: riveUrl,
    preview: !!proposal,
    scene: 'sha256:' + require('crypto').createHash('sha256').update(rml).digest('hex'),
  });
}

module.exports = { serve, findParts, findSources };
