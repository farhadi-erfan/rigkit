// A small localhost server for the demo page and the parts editor.
//
//   GET  /                      the demo page (demo/index.html), or the editor with `editor`
//   GET  /rigkit/...            rigkit's own files (runtime, demo, editor)
//   GET  /characters            editor: folders under the project with parts/layout.json
//   GET  /edit/<id>/<file>      editor: <project>/<id>/parts/<file>
//   GET  /edit/<id>/layout.json editor: draw.py's parts/layout.json with <id>/edits/parts.json on top
//   POST /save/<id>             editor: the layout's changes -> <id>/edits/parts.json (parts/ untouched)
//   POST /svg/<id>/<part>       editor: a part's edited shapes -> <id>/edits/parts/<part>.svg (?from=<part> for a split)
//   GET  /edit/<id>/drawing.json editor: the parts with edited shapes, and whether draw.py's drawing changed since
//   POST /drawing/<id>/<part>?do=revert|keep   editor: Revert to drawing, or keep the edit on today's drawing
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
//   POST /source/<id>/<step>    editor: import (raw file, ?name=), frame, generate, choose, use, mark (JSON)
//   GET  /built                 demo: the characters in the build folder
//   GET  /<anything else>       the project's files
// Listens on 127.0.0.1 unless --host says otherwise. With --base /x every
// route above is served under /x (and still without it, for a proxy that
// strips the prefix); X-Forwarded-Prefix is honoured only with --trust-proxy.
'use strict';
const fs = require('fs');
const http = require('http');
const path = require('path');

const source = require('./source');
const PE = require('./partedits');
const OPS = require('./ops');
const PL = require('./plain');
const ACT = require('./actions');


const KIT = path.join(__dirname, '..', '..');
const TYPES = { '.mp4': 'video/mp4', '.mov': 'video/quicktime', '.webm': 'video/webm', '.m4v': 'video/mp4', '.webp': 'image/webp', '.gif': 'image/gif', '.jpeg': 'image/jpeg', '.html': 'text/html', '.js': 'text/javascript', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.riv': 'application/octet-stream', '.css': 'text/css', '.wasm': 'application/wasm' };

function inside(root, rel) {
  const p = path.resolve(root, '.' + path.sep + rel);
  return p === root || p.startsWith(root + path.sep) ? p : null;
}
// A file the server may hand out from the project or rigkit's folder: inside
// it, no dotfile or dot-directory on the way (.env, .git, .rigkit), and a
// type the pages use (art, images, video, pages, scripts, data, Rive).
const PUBLIC = new Set(['.html', '.js', '.mjs', '.css', '.json', '.svg', '.png', '.jpg', '.jpeg', '.webp', '.gif', '.mp4', '.mov', '.webm', '.m4v', '.mp3', '.wav', '.ogg', '.m4a', '.riv', '.wasm', '.map']);
function publicFile(root, rel) {
  const segs = String(rel).split(/[\\/]+/).filter(Boolean);
  if (segs.some((x) => x.startsWith('.'))) return null;
  const p = inside(root, rel);
  return p && PUBLIC.has(path.extname(p).toLowerCase()) ? p : null;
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
      if (!e.isDirectory() || e.name.startsWith('.') || ['node_modules', 'parts', 'source', 'build', 'rigkit-build', 'imported'].includes(e.name)) continue;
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
// The project's API (the studio's and the CLI's): its .env, `env:` in the
// config, --env files, and the provider / model choices. -> the env files read.
function projectEnv({ root, config, env = [], provider, model, chatProvider, chatModel }) {
  const G = require('./generate');
  const cfgDir = config ? path.dirname(config) : root;
  let cfgEnv = [];
  // On a project file's working copy, env files are read from the folder beside the project file.
  const beside = require('./secrets').projectFolder();
  try { if (config && fs.existsSync(config)) { cfgEnv = [].concat(require('./config').requireConfig(config).env || []).flatMap((e) => [path.resolve(cfgDir, e), ...(beside ? [path.resolve(beside, e)] : [])]); } } catch (e) { /* config errors are reported elsewhere */ }
  const files = [...new Set([...env.map((e) => path.resolve(e)), ...cfgEnv, path.join(cfgDir, '.env'), ...(beside ? [path.join(beside, '.env')] : [])])].filter((f) => fs.existsSync(f));
  for (const f of files) G.loadEnvFile(f);
  if (provider) process.env.RIGKIT_GENERATE = provider;
  if (model) { const p = G.PROVIDERS[provider || 'openai']; if (p && p.model) process.env[p.model] = model; }
  if (chatProvider) process.env.RIGKIT_CHAT = chatProvider;
  if (chatModel) process.env.RIGKIT_CHAT_MODEL = chatModel;
  return files;
}

// A base path ("/admin-rigkit"): "" for none; one or more /segments, no trailing slash.
function normBase(b) {
  if (b == null || b === '' || b === '/') return '';
  const s = '/' + String(b).trim().replace(/^\/+|\/+$/g, '');
  if (!/^(\/[A-Za-z0-9._~-]+)+$/.test(s)) throw new Error(`bad base path "${b}": use something like /admin-rigkit`);
  return s;
}
const LOOPBACK = new Set(['127.0.0.1', 'localhost', '::1']);

// Live updates for an open studio: GET /studio/events is a server-sent stream
// of {files: [...]} whenever a character's edit files, rig, parts layout or a
// behavior file change on disk (a CLI, MCP or other edit; the studio's own
// writes come through too and the page ignores those), and {agent} when the
// agent's activity or pause changes. Polled once a second while someone listens.
function liveEvents(root, config, onChange, agentRoot = root) {
  const clients = new Set();
  let timer = null, last = null;
  const L = require('./agentlive');
  const watched = () => L.watchedFiles(config);
  // The agent's activity and pause (agentlive.js), sent when they change.
  let agentKey = null;
  const agentNow = () => { const a = L.status(agentRoot); return { a, key: JSON.stringify([a.paused, a.since, a.working, a.last && a.last.at]) }; };
  // The project's change log (actions.js): what any process did, by type.
  const A = require('./actions');
  let logAt = A.end(agentRoot);
  // Parts linked to the drawing code follow it (redraw.js): a saved draw.py is drawn
  // again, one character at a time; the change log tells every studio.
  const drawing = new Set();
  const redrawChanged = (files) => {
    let cfg; try { cfg = require('./config').load(config); } catch (e) { return; }
    for (const f of files) {
      if (path.basename(f) !== 'draw.py') continue;
      const c = cfg.characters.find((x) => path.join(path.dirname(x.rig), 'draw.py') === f);
      const RD = require('./redraw');
      if (!c || drawing.has(c.name) || !RD.stale(c)) continue;
      drawing.add(c.name);
      A.record(agentRoot, { type: 'redrawing', character: c.name, by: 'drawing' });
      RD.redrawAsync(c, { cfg }).then((r) => {
        drawing.delete(c.name);
        A.record(agentRoot, r.ok ? { type: 'redrawn', character: c.name, renamed: r.renamed, by: 'drawing' } : { type: 'redraw-failed', character: c.name, error: r.error, by: 'drawing' });
      });
    }
  };
  // Files to tell the pages about: {files, by?} (by: who saved them elsewhere).
  const tellFiles = (changed, by) => {
    if (onChange) onChange(changed);
    redrawChanged(changed);
    const msg = `data: ${JSON.stringify({ files: changed.map((f) => path.relative(root, f).split(path.sep).join('/')), ...(by && by.length ? { by } : {}) })}\n\n`;
    for (const res of clients) res.write(msg);
  };
  // A project file's changes laid out here (follow.js): told at once, not at the next look.
  require('./follow').bus.on('laid-out', ({ files, by }) => {
    if (!clients.size) return;
    tellFiles(files, by);
    last = watched();
  });
  const tick = () => {
    const ch = A.since(agentRoot, logAt);
    logAt = ch.offset;
    for (const c of ch.changes) { const msg = `data: ${JSON.stringify({ change: c })}\n\n`; for (const res of clients) res.write(msg); }
    const now = watched();
    if (last) {
      const changed = [];
      for (const [f, t] of now) if (last.get(f) !== t) changed.push(f);
      for (const f of last.keys()) if (!now.has(f)) changed.push(f);
      if (changed.length) tellFiles(changed);
    }
    last = now;
    const { a, key } = agentNow();
    if (key !== agentKey) { agentKey = key; const msg = `data: ${JSON.stringify({ agent: a })}\n\n`; for (const res of clients) res.write(msg); }
  };
  return (req, res) => {
    res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store', Connection: 'keep-alive', 'X-Accel-Buffering': 'no' });
    res.write(': rigkit live updates\n\n');
    res.write(`data: ${JSON.stringify({ agent: agentNow().a })}\n\n`);
    clients.add(res);
    if (!timer) { last = watched(); logAt = A.end(agentRoot); timer = setInterval(tick, 1000); }
    const ping = setInterval(() => res.write(': ping\n\n'), 25000);
    req.on('close', () => { clients.delete(res); clearInterval(ping); if (!clients.size) { clearInterval(timer); timer = null; } });
  };
}

// base: the path the studio is served under (its pages, fetches and assets
// all follow it); host: the interface to listen on (127.0.0.1 unless asked);
// trustProxy: honour X-Forwarded-Prefix (the base a proxy strips) - off unless asked.
// The access check for a studio a proxy fronts (rigkit editor --access-token-env):
// every request must carry X-Rigkit-Access: <token>. -> (req) => allowed?
function accessCheck(token) {
  if (!token) return () => true;
  if (token.length < 16) throw new Error('the access token must be 16+ characters');
  const want = Buffer.from(token);
  return (req) => {
    const got = Buffer.from(String(req.headers['x-rigkit-access'] || ''));
    return got.length === want.length && require('crypto').timingSafeEqual(got, want);
  };
}

function serve({ root, out, port, page, config, env = [], provider, model, chatProvider, chatModel, base = '', host = '127.0.0.1', trustProxy = false, mcp = null, git = null, accessToken = '' }) {
  const allowed = accessCheck(accessToken);
  ENV_FILES = projectEnv({ root, config, env, provider, model, chatProvider, chatModel });
  const BASE = normBase(base);
  const projectRootOf = () => (config ? path.dirname(config) : root);
  const mcpHandler = mcp ? require('./mcp').httpHandler({ root, config, token: mcp.token, allowOrigins: mcp.allowOrigins }) : null;
  const events = liveEvents(root, config, git ? () => git.mark() : null, projectRootOf());
  // The studio sends its AI work to a connected agent (rigkit mcp), keys otherwise.
  const AG = require('./agent');
  const projectRoot = config ? path.dirname(config) : root;
  if (config && fs.existsSync(config)) AG.enable(projectRoot);
  // Note the project in this computer's list (rigkit home), unless it's a throwaway or hosted copy.
  if (!git) { try { const H = require('./home'), d = H.projectDirOf(projectRoot); if (H.worthNoting(d)) { H.record(d); H.close(); } } catch (e) { /* the list is a convenience */ } }
  // The base for one request: the configured one, or (only with trustProxy) the proxy's X-Forwarded-Prefix.
  const baseOf = (req) => {
    if (trustProxy && req.headers['x-forwarded-prefix']) { try { return normBase(req.headers['x-forwarded-prefix']); } catch (e) { /* ignored */ } }
    return BASE;
  };
  // An HTML page, told its base: window.RIGKIT_BASE for its scripts, and its
  // own absolute src / href attributes moved under the base.
  const pageFile = (res, f, B) => {
    if (!fs.existsSync(f)) return send(res, 404, 'not found');
    let html = fs.readFileSync(f, 'utf8');
    html = html.replace(/<head>/i, `<head>\n<script>window.RIGKIT_BASE = ${JSON.stringify(B)};${process.env.RIGKIT_HOME_URL ? ` window.RIGKIT_HOME = ${JSON.stringify(process.env.RIGKIT_HOME_URL)};` : ''}</script>`);
    if (B) html = html.replace(/(\s(?:src|href)=")\/(?!\/)/g, `$1${B}/`);
    res.writeHead(200, { 'Content-Type': 'text/html', 'Cache-Control': 'no-store' });
    res.end(html);
  };
  // Errors reach the studio in plain words (plain.js); raw: as they are (MCP).
  const send = (res, code, body, type = 'text/plain', raw = false) => {
    res.writeHead(code, { 'Content-Type': type, 'Cache-Control': 'no-store' });
    res.end(code >= 400 && type === 'text/plain' && !raw ? PL.plain(body) : body);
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
    const agent = require('./agent').reachable(projectRootOf());
    return { ...source.read(d), generator: !!conf.command || !!agent, configured, agent, providers: G.available() };
  };
  const partsDir = (id) => {
    const d = inside(root, decodeURIComponent(id));
    return d && fs.existsSync(path.join(d, 'parts', 'layout.json')) ? path.join(d, 'parts') : null;
  };

  // The working copy, verify on GitHub, publish.
  const GS = require('./gitsync');
  // The publish hook's token leaves the environment now, before any job runs.
  try { if (config && fs.existsSync(config)) GS.publishSettings(require('./config').load(config)); } catch (e) { /* reported when used */ }
  let verifyJob = null;
  const verifyDir = path.join(require('os').tmpdir(), `rigkit-verify-${process.pid}`);
  const sendJson = (res, o) => send(res, 200, JSON.stringify(o), 'application/json');
  async function gitRoutes(req, res, p) {
    const cfg = config && fs.existsSync(config) ? require('./config').load(config) : null;
    if (p === '/studio/git' ) return sendJson(res, git ? { enabled: true, ...git.status(), verifyWorkflow: (cfg && cfg.verify && cfg.verify.workflow) || 'verify.yml' } : { enabled: false });
    if (p === '/studio/publish') {
      const ps = GS.publishSettings(cfg);
      if (req.method !== 'POST') return sendJson(res, ps ? { enabled: true, host: new URL(ps.url).host, channel: ps.channel, channels: ps.channels, ready: ps.ready, tokenEnv: ps.tokenEnv } : { enabled: false });
      if (!ps) throw new Error('no publish hook: set publish.url in rigkit.config.js (or RIGKIT_PUBLISH_URL)');
      const a = JSON.parse((await body(req)) || '{}');
      // The draft branch first, so the hook builds what was saved.
      let info = {};
      if (git) { await git.sync(); const st = git.status(); if (st.state === 'error') throw new Error(`saving to ${st.draft} failed first: ${st.error}`); info = { repo: st.repo, branch: st.draft, base: st.base, commit: st.commit, pr: st.pr ? st.pr.url : null }; }
      else { const r = GS.git(root, ['rev-parse', 'HEAD'], { allowFail: true }); info = { commit: r.status === 0 ? r.stdout.trim() : null, branch: (GS.git(root, ['rev-parse', '--abbrev-ref', 'HEAD'], { allowFail: true }).stdout || '').trim() || null }; }
      const channel = /^[\w.-]{1,40}$/.test(a.channel || '') ? a.channel : ps.channel;
      const r = await GS.publish(ps, { ...info, channel, characters: Array.isArray(a.characters) ? a.characters : undefined, requestedAt: new Date().toISOString() });
      return sendJson(res, { ...r, sent: { ...info, channel } });
    }
    if (!git) throw new Error('the studio isn\'t on a Git working copy (rigkit editor --repo)');
    if (p === '/studio/git/sync') { await git.sync(); return sendJson(res, git.status()); }
    if (p === '/studio/git/verify') {
      const st = git.status();
      const workflow = (cfg && cfg.verify && cfg.verify.workflow) || 'verify.yml';
      if (req.method === 'POST') {
        await git.sync();
        if (git.status().state === 'error') throw new Error(`saving to ${st.draft} failed first: ${git.status().error}`);
        verifyJob = { ...(await GS.verifyStart({ repo: git.repoUrl, ref: st.draft, workflow })), commit: git.status().commit };
        return sendJson(res, { state: 'queued', ...verifyJob });
      }
      if (!verifyJob) return sendJson(res, { state: 'none' });
      const v = await GS.verifyStatus({ repo: git.repoUrl, ref: verifyJob.ref, workflow: verifyJob.workflow, since: verifyJob.since, extractTo: verifyDir });
      if (v.state === 'completed') verifyJob.done = v;
      return sendJson(res, { ...verifyJob, ...v });
    }
    const fm = p.match(/^\/studio\/git\/verify\/file\/(.+)$/);
    if (fm) return file(res, inside(verifyDir, decodeURIComponent(fm[1])));
    return send(res, 404, 'not found');
  }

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
        { const L = OPS.layers(cfg, ch); try { const all = require('./naming').all({ cfg, cfgFile: config }, ch.name); L.names = { expressions: Object.fromEntries(all.expression.map((x) => [x.key, x.label])), options: all.option.reduce((o, x) => ((o[x.expression] = o[x.expression] || {})[x.key] = x.label, o), {}) }; } catch (e) { /* the keys, then */ }
          send(res, 200, JSON.stringify(L), 'application/json'); return true; }
      } catch (e) { { send(res, 400, e.message); return true; } }
    }
  }

  const handle = async (req, res) => {
    const url = new URL(req.url, 'http://x');
    const B = baseOf(req);
    let p = url.pathname;
    // /health stays open (a host's health check; nothing in it), under the base or not.
    if (p === '/health' || p === `${B}/health`) { res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }); return res.end('{"ok":true}'); }
    // Everything else (pages, assets, the live stream, MCP) needs the proxy's header when an access token is set.
    if (!allowed(req)) { res.writeHead(403); return res.end(); }
    // Under a base: /base -> /base/; /base/x is served as /x. A path without the
    // base is served too, for a proxy that strips it.
    if (B) {
      if (p === B) { res.writeHead(301, { Location: B + '/' + url.search }); return res.end(); }
      if (p.startsWith(B + '/')) p = p.slice(B.length);
    }
    // A Git working copy (rigkit editor --repo): every successful write is saved to the draft branch, debounced.
    if (git && req.method === 'POST' && !p.startsWith('/studio/git') && p !== '/studio/publish') res.on('finish', () => { if (res.statusCode < 400) git.mark(); });
    if (p.startsWith('/studio/git') || p === '/studio/publish') return gitRoutes(req, res, p).catch((e) => send(res, 400, e.message));
    // MCP for a remote harness (rigkit editor --mcp): <base>/mcp, bearer token.
    if (p === '/mcp' && mcpHandler) return mcpHandler(req, res).catch((e) => send(res, 500, e.message, 'text/plain', true)); // checks its token before reading the body
    if (p === '/studio/events') return events(req, res);
    // The connected agent and its tasks (the studio shows them).
    // Pause and resume the agent's edits (agentlive.js); the studio locks editing while it works.
    if (p === '/studio/agent/pause' && req.method === 'POST') return send(res, 200, JSON.stringify(require('./agentlive').setPaused(projectRoot, true, config)), 'application/json');
    if (p === '/studio/agent/resume' && req.method === 'POST') return send(res, 200, JSON.stringify(require('./agentlive').setPaused(projectRoot, false, config)), 'application/json');
    // The coordinator's import step: a style reference from a link.
    if (p === '/studio/import-ref' && req.method === 'POST') {
      try {
        const a = JSON.parse((await body(req)) || '{}');
        const r = await require('./actions').importRef({ config, root: projectRoot, by: 'studio' }, { character: a.character, url: a.url, note: a.note, licence: a.licence });
        return send(res, 200, JSON.stringify(r), 'application/json');
      } catch (e) { return send(res, 400, e.message); }
    }
    // Stop waiting for a task (the agent went quiet).
    if (p === '/studio/agent/stop' && req.method === 'POST') {
      try { const a = JSON.parse((await body(req)) || '{}'); AG.stop(projectRoot, String(a.id || '')); return send(res, 200, '{"stopped":true}', 'application/json'); } catch (e) { return send(res, 400, e.message); }
    }
    // Start the person's own agent for the work that waits (agentwake.js): only from this
    // computer, and only from the studio's own page.
    if (p === '/studio/agent/wake' && req.method === 'POST') {
      const from = req.socket.remoteAddress || '', site = req.headers['sec-fetch-site'], origin = req.headers.origin;
      if (trustProxy || !/^(::1|127\.|::ffff:127\.)/.test(from)) return send(res, 403, 'only the computer the studio runs on can start its agent');
      if ((site && site !== 'same-origin') || (origin && origin.replace(/^https?:\/\//, '') !== req.headers.host)) return send(res, 403, 'only the studio can start the agent');
      try { return send(res, 200, JSON.stringify(require('./agentwake').wake(projectRoot)), 'application/json'); } catch (e) { return send(res, 400, e.message); }
    }
    // A message to the coordinator's running task (the chat stays open while it works).
    if (p === '/studio/agent/tell' && req.method === 'POST') {
      const a = JSON.parse((await body(req)) || '{}');
      const t = AG.list(projectRoot).filter((x) => x.kind === 'chat' && /^coordinator/.test(x.title || '')).pop();
      if (!t) return send(res, 200, JSON.stringify({ delivered: null }), 'application/json');
      AG.tell(projectRoot, t.id, String(a.text || ''));
      return send(res, 200, JSON.stringify({ delivered: t.id }), 'application/json');
    }
    if (p === '/studio/agent') return send(res, 200, JSON.stringify({ live: require('./agentlive').status(projectRoot), connected: AG.connected(projectRoot), where: AG.whereIs(projectRoot).state, wake: (() => { try { const W = require('./agentwake'); return { can: W.can(projectRoot), last: W.last(projectRoot) }; } catch (e) { return null; } })(), harness: AG.harness(projectRoot), tasks: AG.list(projectRoot, { all: true }).slice(-8).map((t) => ({ id: t.id, kind: t.kind, title: t.title, state: t.state, created: t.created, claimedBy: t.claimedBy || null, progress: (t.progress[t.progress.length - 1] || {}).message || null, lastAt: (t.progress[t.progress.length - 1] || {}).at || t.created || null, error: t.error || null, created: t.created, unread: AG.unread(t), steps: t.state === 'claimed' ? t.progress.filter((x) => x.message !== 'claimed').map((x) => x.message).slice(-30) : [] })) }), 'application/json');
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
        // changes go to edits/parts.json, which rigkit build merges in (ops.js, shared with the CLI).
        const out = OPS.saveLayout(path.dirname(d), layout);
        return send(res, 200, out ? `saved to ${path.relative(root, out)}` : 'saved (no changes from draw.py)');
      }
      m = p.match(/^\/svg\/([^/]+)\/([a-zA-Z0-9_-]+)$/);
      if (m) {
        const d = partsDir(m[1]);
        if (!d) return send(res, 404, 'no such character');
        const svg = await body(req);
        // edits/parts/<part>.svg (parts/ keeps draw.py's); ops.js, shared with the CLI.
        try { OPS.saveSvg(path.dirname(d), m[2], svg, url.searchParams.get('from')); } catch (e) { return send(res, 400, e.message); }
        return send(res, 200, 'saved');
      }
      m = p.match(/^\/drawing\/([^/]+)\/([a-zA-Z0-9_-]+)$/);
      if (m) {
        const d = partsDir(m[1]);
        if (!d) return send(res, 404, 'no such character');
        const act = url.searchParams.get('do');
        try {
          if (act === 'revert') OPS.revertShapes(path.dirname(d), m[2]);
          else if (act === 'keep') OPS.keepShapes(path.dirname(d), m[2], url.searchParams.get('hash'));
          else return send(res, 400, 'do=revert or do=keep');
        } catch (e) { return send(res, 400, e.message); }
        return send(res, 200, JSON.stringify(PE.drawing(path.dirname(d))), 'application/json');
      }
      if (p.startsWith('/studio/')) return studio(req, res, p, config, root).catch((e) => (e.status === 409 ? send(res, 409, JSON.stringify({ error: e.message, fallback: e.fallback, fallbackKind: e.fallbackKind }), 'application/json') : send(res, e.configError ? 422 : 400, e.message)));
      m = p.match(/^\/source\/([^/]+)\/(import|import-url|frame|generate|choose|use|mark)$/);
      if (m) {
        const d = sourceDir(m[1]);
        const act = { config, root: projectRootOf(), by: 'studio' };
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
              const provider = a.provider && a.provider !== 'command' && a.provider !== 'agent' ? String(a.provider) : undefined;
              const agent = a.provider === 'agent' ? (require('./agent').reachable(projectRootOf()) ? projectRootOf() : null) : null;
              if (a.provider === 'agent' && !agent) throw new Error('no agent is connected (rigkit mcp); pick a provider');
              await ACT.generate(act, { character: d, agent, prompt: a.prompt, count: Math.max(1, Math.min(8, +a.count || 2)), reference: a.reference || null, provider, model: a.model || undefined, turnaround: a.turnaround || undefined });
            }
            if (m[2] === 'choose') ACT.choose(act, { character: d, pick: a.pick });
            if (m[2] === 'mark') ACT.mark(act, { character: d, id: String(a.id || ''), notes: a.notes, picked: a.picked });
            if (m[2] === 'use') ACT.reference(act, { character: d, view: a.view || null, stage: a.stage || [700, 1000], column: Array.isArray(a.column) ? a.column.map(Number) : null, row: Array.isArray(a.row) ? a.row.map(Number) : null, crop: Array.isArray(a.crop) ? a.crop.map(Number) : null });
          }
          return send(res, 200, JSON.stringify(state(d)), 'application/json');
        } catch (e) {
          return send(res, 400, e.message);
        }
      }
      if (await layersRoute(p, req, res)) return;
      return send(res, 404, 'not found');
    }
    if (p === '/') return pageFile(res, path.join(KIT, page), B);
    if (p === '/source') return pageFile(res, path.join(KIT, 'editor', 'source.html'), B);
    if (p === '/parts') return pageFile(res, path.join(KIT, 'editor', 'editor.html'), B);
    if (p === '/scenarios') return pageFile(res, path.join(KIT, 'editor', 'scenarios.html'), B);
    if (p === '/scenario-monitor') return pageFile(res, path.join(KIT, 'editor', 'scenario-monitor.html'), B);
    if (p.startsWith('/studio/')) return studio(req, res, p, config, root).catch((e) => (e.status === 409 ? send(res, 409, JSON.stringify({ error: e.message, fallback: e.fallback, fallbackKind: e.fallbackKind }), 'application/json') : send(res, e.configError ? 422 : 400, e.message)));
    if (p === '/source-dirs') return send(res, 200, JSON.stringify(findSources(root)), 'application/json');
    let s = p.match(/^\/source\/([^/]+)$/);
    if (s) {
      const d = sourceDir(s[1]);
      return d ? send(res, 200, JSON.stringify(state(d)), 'application/json') : send(res, 404, 'no such folder');
    }
    if (p.startsWith('/rigkit/')) return file(res, publicFile(KIT, p.slice('/rigkit/'.length)));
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
        res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', 'X-Rigkit-Warnings': encodeURIComponent(PL.all(warnings).join('\n')) });
        return res.end(JSON.stringify(layout));
      }
      if (d && name === 'drawing.json') return send(res, 200, JSON.stringify(PE.drawing(d)), 'application/json');
      // The reference under the parts: reference.json's image, which usually sits
      // outside parts/ (../reference-front.png), where a URL with ../ can't reach.
      // ?view=: that view's reference (its own, else reference-<view>.png beside
      // the drawing); with none, the first view's.
      if (d && name === 'reference-image') {
        let r = {};
        try { r = JSON.parse(fs.readFileSync(path.join(partsD, 'reference.json'), 'utf8')); } catch (e) { /* none */ }
        const v = /^[\w-]+$/.test(url.searchParams.get('view') || '') ? url.searchParams.get('view') : null;
        const beside = v && fs.existsSync(path.resolve(partsD, '..', `reference-${v}.png`)) ? `../reference-${v}.png` : null;
        const img = (v && ((r.views || {})[v] || beside)) || (v ? null : r.image);
        return file(res, img ? publicFile(root, path.relative(root, path.resolve(partsD, img))) : null);
      }
      const svgM = name.match(/^([a-zA-Z0-9_-]+)\.svg$/);
      if (d && svgM && fs.existsSync(PE.svgOf(d, svgM[1]))) return file(res, PE.svgOf(d, svgM[1]));
      return file(res, d && publicFile(partsD, name));
    }
    if (p === '/built') {
      const names = fs.existsSync(out) ? fs.readdirSync(out).filter((f) => f.endsWith('.rigkit.js')).map((f) => f.replace(/\.rigkit\.js$/, '')) : [];
      const rel = path.relative(root, out).split(path.sep).join('/');
      const stampOf = (n) => { try { return JSON.parse(fs.readFileSync(path.join(out, n + '.riv.json'), 'utf8')); } catch (e) { return null; } };
      const list = names.map((n) => ({ name: n, art: `/${rel}/${n}.rigkit.js`, riv: fs.existsSync(path.join(out, n + '.riv')) ? `/${rel}/${n}.riv` : null, stamp: stampOf(n) }));
      return send(res, 200, JSON.stringify(list), 'application/json');
    }
    return file(res, publicFile(root, decodeURIComponent(p.slice(1))), req);
  };
  // A request that fails answers with its error; it never takes the server down.
  // The assistant's effort for this request (the studio's per-area setting): read by assistant.ask.
  const server = http.createServer((req, res) => require('./assistant').withEffort(req.headers['x-rigkit-effort'], () => require('./assistant').withUse(req.headers['x-rigkit-use'], () => handle(req, res))).catch((e) => {
    console.error(`rigkit: ${req.method} ${req.url.split('?')[0]}: ${e.message}`);
    if (res.headersSent) return res.destroy();
    send(res, e.configError ? 422 : 500, e.message);
  }));
  if (!LOOPBACK.has(host)) console.warn(`rigkit: listening on ${host}: the studio has no login of its own and can run rigkit's steps and write files, so keep it behind an authenticating proxy.`);
  server.listen(port, host, () => {
    console.log(`rigkit: http://${host.includes(':') ? `[${host}]` : host}:${server.address().port}${BASE}/  (Ctrl+C to stop)`);
    // "localhost" is ::1 first in some browsers (Brave, Safari): answer there too,
    // on the same port, when the studio is on the IPv4 loopback.
    if (host !== '127.0.0.1') return;
    const v6 = http.createServer((req, res) => server.emit('request', req, res));
    v6.on('error', () => {}); // no IPv6 here, or the port is taken there: IPv4 still works
    v6.listen(server.address().port, '::1');
    const close = server.close.bind(server);
    server.close = (cb) => { v6.close(); return close(cb); };
  });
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
  const json = (o) => { res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }); res.end(JSON.stringify(PL.deep(o))); };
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
      if (r.problem) { per[k].ok = false; per[k].problems.push(`${what}: ${r.problem}`); }
      if (r.note) per[k].notes.push(`${what}: ${r.note}`);
    }
    return json({ characters: per, project, projectOk: project.every((r) => !r.problem), running: [...JOBS.values()].filter((j) => !j.done).map((j) => j.label) });
  }
  if (p === '/studio/rive-status') return json(rive.status());
  // The coordinator (ops.js coordinate) and the characters it, or the user, makes.
  // .golzar packages and the assistant chats.
  if (p === '/studio/export' || p === '/studio/import' || p === '/studio/chats') {
    const ctx = { config: configFile, root: path.dirname(configFile), by: 'studio' }, url = new URL(req.url, 'http://x');
    const raw = () => new Promise((ok) => { const c = []; req.on('data', (d) => c.push(d)); req.on('end', () => ok(Buffer.concat(c))); });
    if (p === '/studio/export') {
      const e = require('./actions').exportChar(ctx, { character: url.searchParams.get('character'), history: url.searchParams.get('history') !== '0' });
      res.writeHead(200, { 'Content-Type': 'application/zip', 'Content-Disposition': `attachment; filename="${e.file}"`, 'Cache-Control': 'no-store' });
      return res.end(e.data);
    }
    if (req.method !== 'POST' && p === '/studio/import') throw new Error('POST it');
    if (p === '/studio/import') return json(require('./actions').importChar(ctx, await raw(), { name: url.searchParams.get('name') || undefined }));
    const G = require('./golzar');
    const dirFor = (name) => { if (!name) return null; try { return require('./actions').charOf(ctx, name).dir; } catch (e) { return null; } };
    if (req.method === 'POST') { const a = JSON.parse((await raw()).toString('utf8') || '{}'); G.saveChats(ctx.root, dirFor(a.character), { areas: a.areas, coordinator: a.coordinator }); return json({ ok: true }); }
    return json(G.loadChats(ctx.root, dirFor(url.searchParams.get('character'))));
  }
  if (p === '/studio/coordinate' || p === '/studio/new-character') {
    if (req.method !== 'POST') throw new Error('POST it');
    const a = await new Promise((ok) => { const c = []; req.on('data', (d) => c.push(d)); req.on('end', () => ok(JSON.parse(Buffer.concat(c).toString('utf8') || '{}'))); });
    if (p === '/studio/new-character') return json(require('./actions').newCharacter({ config: configFile, root: path.dirname(configFile), by: 'studio' }, { name: a.name, kind: a.kind }));
    // Motion to import: a library clip, or a file uploaded to motion-upload (its path, for the agent's tools).
    let motion = null;
    if (a.motion && typeof a.motion.id === 'string') {
      const id = a.motion.id;
      const file = id.startsWith('upload:') && /^[\w.-]+$/.test(id.slice(7)) && fs.existsSync(path.join(motionDir, id.slice(7))) ? path.join(motionDir, id.slice(7)) : /^[\w-]+$/.test(id) ? id : null;
      if (file) motion = { clip: file, label: String(a.motion.label || id).slice(0, 80), state: a.motion.state ? String(a.motion.state).slice(0, 60) : null };
    }
    return json(await OPS.coordinate(cfg, { message: a.message, character: a.character, tab: a.tab, state: a.state, history: Array.isArray(a.history) ? a.history : [], expect: a.expect, motion }));
  }
  let jm = p.match(/^\/studio\/job\/(\d+)$/);
  if (jm) {
    const j = JOBS.get(+jm[1]);
    if (!j) throw new Error('no such job');
    return json({ label: j.label, done: j.done, code: j.code, log: j.log.join('') });
  }
  // Copying a state to other characters, and colour slots: the CLI's own
  // commands (rigkit anim <c> copy, rigkit parts <c> slot|slots), answered as JSON.
  // Motion files for Import motion: kept in the temp folder, named by a token.
  const motionDir = path.join(require('os').tmpdir(), 'rigkit-motion');
  // A behavior as a shared file (.modiri): download one (GET), or bring one in (POST the file).
  if (p === '/studio/behavior-file') {
    const u = new URL(req.url, 'http://x'), target = String(u.searchParams.get('target') || '');
    if (!/^(project:)?[\w-]+$/.test(target)) throw new Error('a behavior in the project');
    const os = require('os'), dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rigkit-modiri-')), kit = path.join(__dirname, '..', '..', 'bin', 'rigkit.js');
    const cli = (args) => { const r = require('child_process').spawnSync(process.execPath, [kit, 'behavior', target, ...args, '--config', configFile], { cwd: path.dirname(configFile), encoding: 'utf8' }); if (r.status !== 0) throw new Error(((r.stderr || r.stdout || '').trim().replace(/^rigkit: /, '')) || 'failed'); return r.stdout; };
    try {
      if (req.method === 'POST') {
        const f = path.join(dir, 'in.modiri');
        fs.writeFileSync(f, await new Promise((ok) => { const c = []; req.on('data', (d) => c.push(d)); req.on('end', () => ok(Buffer.concat(c))); }));
        const r = JSON.parse(cli(['import', f, '--json', ...(u.searchParams.get('replace') ? ['--replace'] : [])]));
        const ch0 = cfg.characters.find((c) => c.name === target);
        if (ch0) require('./actions').record(path.dirname(configFile), { type: 'edited', character: target, tab: 'behavior', by: 'studio' });
        return json(r);
      }
      const out = path.join(dir, `${target.replace(/^project:/, '')}.modiri`);
      cli(['export', '--out', out]);
      res.writeHead(200, { 'Content-Type': 'application/octet-stream', 'Content-Disposition': `attachment; filename="${path.basename(out)}"`, 'Cache-Control': 'no-store' });
      return res.end(fs.readFileSync(out));
    } finally { fs.rmSync(dir, { recursive: true, force: true }); }
  }
  // A character's limb choices as a shared file (.ayish), to download.
  if (p === '/studio/limbs-file') {
    const who = String(new URL(req.url, 'http://x').searchParams.get('character') || '');
    if (!cfg.characters.some((c) => c.name === who)) throw new Error('a character in the project');
    const os = require('os'), dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rigkit-ayish-')), out = path.join(dir, `${who}-limbs.ayish`);
    try {
      const r = require('child_process').spawnSync(process.execPath, [path.join(__dirname, '..', '..', 'bin', 'rigkit.js'), 'anim', who, 'limbs', 'export', '--out', out, '--config', configFile], { cwd: path.dirname(configFile), encoding: 'utf8' });
      if (r.status !== 0) throw new Error(((r.stderr || r.stdout || '').trim().replace(/^rigkit: /, '')) || 'failed');
      res.writeHead(200, { 'Content-Type': 'application/octet-stream', 'Content-Disposition': `attachment; filename="${path.basename(out)}"`, 'Cache-Control': 'no-store' });
      return res.end(fs.readFileSync(out));
    } finally { fs.rmSync(dir, { recursive: true, force: true }); }
  }
  // A character's animations as a shared file (.ezati), to download.
  if (p === '/studio/animations-file') {
    const u = new URL(req.url, 'http://x'), who = String(u.searchParams.get('character') || ''), states = String(u.searchParams.get('states') || '');
    if (!cfg.characters.some((c) => c.name === who) || !/^[\w,-]+$/.test(states)) throw new Error('a character in the project, and its states');
    if (u.searchParams.get('for') === 'bvh') { // one animation for 3D tools (bvhout.js)
      const r = require('./bvhout').exportBvh(require('./config').load(configFile), cfg.characters.find((c) => c.name === who), states);
      res.writeHead(200, { 'Content-Type': 'application/octet-stream', 'Content-Disposition': `attachment; filename="${who}-${states}.bvh"`, 'Cache-Control': 'no-store' });
      return res.end(r.text);
    }
    const os = require('os'), dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rigkit-ezati-')), out = path.join(dir, `${who}-${states.includes(',') ? 'animations' : states}.ezati`);
    try {
      const r = require('child_process').spawnSync(process.execPath, [path.join(__dirname, '..', '..', 'bin', 'rigkit.js'), 'anim', who, 'export', states, '--out', out, '--config', configFile], { cwd: path.dirname(configFile), encoding: 'utf8' });
      if (r.status !== 0) throw new Error(((r.stderr || r.stdout || '').trim().replace(/^rigkit: /, '')) || 'failed');
      res.writeHead(200, { 'Content-Type': 'application/octet-stream', 'Content-Disposition': `attachment; filename="${path.basename(out)}"`, 'Cache-Control': 'no-store' });
      return res.end(fs.readFileSync(out));
    } finally { fs.rmSync(dir, { recursive: true, force: true }); }
  }
  if (p === '/studio/motion-upload') {
    if (req.method !== 'POST') throw new Error('POST the file');
    const name = String(new URL(req.url, 'http://x').searchParams.get('name') || '');
    const ext = (name.match(/\.(bvh|fbx|glb|gltf|dae|nodemc|stknds|nodes|pose\.json|ezati|ayish)$/i) || [])[0];
    if (!ext) throw new Error('a .bvh, .fbx, .glb, .gltf, .dae, Stick Nodes .nodemc/.stknds/.nodes or a captured take');
    const buf = await new Promise((ok, no) => { const c = []; let n = 0; req.on('data', (d) => { n += d.length; if (n > 64 << 20) { no(new Error('over 64 MB')); req.destroy(); } else c.push(d); }); req.on('end', () => ok(Buffer.concat(c))); });
    fs.mkdirSync(motionDir, { recursive: true });
    const token = `${Date.now().toString(36)}-${name.slice(0, -ext.length).replace(/[^\w-]+/g, '_').slice(0, 60)}${ext.toLowerCase()}`;
    fs.writeFileSync(path.join(motionDir, token), buf);
    return json({ token });
  }
  if (p === '/studio/mocap-list') {
    // Every clip in one list (shipped + CMU's catalog), with its category and view.
    const ML = require('./mocaplib');
    return json({ categories: ML.CATEGORY_NAMES, clips: ML.all() });
  }
  // CMU's catalogue (2,435 clips), searched by words; a clip downloads the first time it's used.
  if (p === '/studio/mocap-search') {
    const q = String(new URL(req.url, 'http://x').searchParams.get('q') || '').slice(0, 80);
    if (!q.trim()) return json([]);
    const kit = path.join(__dirname, '..', '..', 'bin', 'rigkit.js');
    const r = require('child_process').spawnSync(process.execPath, [kit, 'mocap', 'search', ...q.split(/\s+/).filter(Boolean), '--json', '--limit', '80', '--config', configFile], { cwd: path.dirname(configFile), encoding: 'utf8', maxBuffer: 1 << 26 });
    if (r.status !== 0) throw new Error((r.stderr || '').trim() || 'mocap search failed');
    return json(JSON.parse(r.stdout).clips.map((c) => ({ id: c.id, title: c.title, loop: !!c.loop, seconds: c.seconds, tags: c.tags, source: c.source, where: c.where })));
  }
  if (p === '/studio/edit-cmd') {
    if (req.method !== 'POST') throw new Error('POST it');
    const a = JSON.parse((await new Promise((ok) => { const c = []; req.on('data', (d) => c.push(d)); req.on('end', () => ok(Buffer.concat(c).toString('utf8'))); })) || '{}');
    const args = (a.args || []).map(String);
    // from-mocap: a library clip / CMU id, or a file uploaded to motion-upload (upload:<token>).
    // A shared limb mapping, uploaded: limbs import upload:<token>.
    if (a.tool === 'anim' && args[0] === 'limbs' && args[1] === 'import') {
      const t = String(args[2] || '').replace(/^upload:/, '');
      if (!/^[\w.-]+\.ayish$/.test(t) || !fs.existsSync(path.join(motionDir, t))) throw new Error('that upload has gone: choose the file again');
      args[2] = path.join(motionDir, t);
    }
    if (a.tool === 'anim' && (args[0] === 'from-mocap' || args[0] === 'import')) {
      const src = args[1] || '';
      if (src.startsWith('upload:')) { const t = src.slice(7); if (!/^[\w.-]+$/.test(t) || !fs.existsSync(path.join(motionDir, t))) throw new Error('that upload has gone: choose the file again'); args[1] = path.join(motionDir, t); }
      else if (args[0] === 'import' || !/^[\w-]+$/.test(src)) throw new Error(args[0] === 'import' ? 'an uploaded animation file' : 'a library clip, a CMU id or an uploaded file');
    }
    const ok = (a.tool === 'anim' && ['copy', 'from-mocap', 'new-state', 'limbs', 'import'].includes(args[0])) || (a.tool === 'parts' && ['slot', 'slots', 'hands'].includes(args[0])) || (a.tool === 'rig' && args[0] === 'view' && ['add', 'rm'].includes(args[1]));
    if (!ok || !cfg.characters.some((c) => c.name === a.character)) throw new Error('anim copy / from-mocap / new-state / limbs / import, parts slot / slots / hands, or rig view add / rm, for a character in the project');
    if (a.tool === 'anim' && args[0] === 'from-mocap' && args.includes('--apply')) { try { require('./versions').save(path.dirname(configFile), cfg.characters.find((c) => c.name === a.character), { note: `before importing motion into ${args[args.indexOf('--state') + 1] || 'a state'}`, by: 'studio', auto: true }); } catch (e) { /* nothing to save yet */ } }
    if (a.tool === 'parts' && args[0] === 'hands') { try { require('./versions').save(path.dirname(configFile), cfg.characters.find((c) => c.name === a.character), { note: args[1] === 'remove' ? 'before taking the hands out' : 'before two-sided hands', by: 'studio', auto: true }); } catch (e) { /* nothing to keep */ } }
    const kit = path.join(__dirname, '..', '..', 'bin', 'rigkit.js');
    const r = require('child_process').spawnSync(process.execPath, [kit, a.tool, a.character, ...args, '--config', configFile, ...(a.json ? ['--json'] : [])], { cwd: path.dirname(configFile), encoding: 'utf8', maxBuffer: 1 << 26 });
    if (r.status !== 0) throw new Error(((r.stderr || r.stdout || '').trim().replace(/^rigkit: /, '')) || 'failed');
    const pr = path.dirname(configFile);
    const looked = a.tool === 'anim' && ((args[0] === 'from-mocap' && !args.includes('--apply')) || (args[0] === 'limbs' && !(args[1] && !String(args[1]).startsWith('--')))); // a preview or a look: nothing written
    if (a.tool === 'anim' && !looked) for (const n of (a.touched || [a.character])) require('./actions').record(pr, { type: 'edited', character: n, tab: 'animate', by: 'studio' });
    let out = r.stdout; try { out = JSON.parse(r.stdout); } catch (e) { /* text */ }
    return json({ out });
  }
  // Scenarios (scenario.js): the Scenarios tab reads, edits and exports them.
  if (p.startsWith('/studio/scenario')) {
    const SC = require('./scenario');
    const q = new URL(req.url, 'http://x').searchParams;
    const body = async () => (req.method === 'POST' ? JSON.parse((await new Promise((ok) => { const c = []; req.on('data', (d) => c.push(d)); req.on('end', () => ok(Buffer.concat(c).toString('utf8'))); })) || '{}') : {});
    const out = path.join(path.dirname(configFile), 'exports');
    // The scenarios it places ride along, for the player (never saved: normalize drops them).
    const withNested = (x) => ({ ...x, nested: SC.nestedOf(configFile, x) });
    if (p === '/studio/scenarios') {
      // The scenarios, and what they can use: each character's animations and inputs, and its built art.
      const chars = cfg.characters.map((ch) => {
        let states = [], inputs = {};
        try { const st = require('./config').setupFor(cfg, ch); states = Object.keys(st.states); const d = typeof st.inputs === 'function' ? st.inputs(ch.options || {}) : st.inputs || {}; inputs = Object.fromEntries(Object.entries(d).filter(([, x]) => x && !x.views).map(([k, x]) => [k, { type: x.type || (typeof x.default === 'boolean' ? 'boolean' : 'number'), default: x.default, min: x.min, max: x.max }])); } catch (e) { /* not drawn yet */ }
        const art = path.join(cfg.out, ch.name + '.rigkit.js');
        return { name: ch.name, states, inputs, art: fs.existsSync(art) ? '/' + rel(art) + '?v=' + Math.round(fs.statSync(art).mtimeMs) : null };
      });
      return json({ scenarios: SC.list(configFile), characters: chars, eases: SC.EASES });
    }
    if (p === '/studio/scenario' && req.method === 'GET') {
      const s = SC.read(configFile, q.get('name'));
      const vid = path.join(out, s.name + '.mp4');
      return json({ scenario: withNested(s), warnings: SC.check(configFile, s), assets: '/' + rel(SC.assetsOf(configFile, s.name)) + '/', video: fs.existsSync(vid) ? { at: fs.statSync(vid).mtimeMs } : null });
    }
    if (p === '/studio/scenario' && req.method === 'POST') {
      // {name, op} one change, {name, scenario} the whole thing (undo), {name, create: {…settings}}, {name, remove: true}.
      const a = await body();
      if (a.create) {
        if (!SC.NAME.test(a.name || '')) throw new Error('name it with lowercase letters, digits and -, starting with a letter');
        if (fs.existsSync(SC.fileOf(configFile, a.name))) throw new Error(`there's a scenario called ${a.name} already`);
        const n = SC.write(configFile, SC.blank(a.name, a.create));
        return json({ scenario: withNested(n), warnings: SC.check(configFile, n) });
      }
      if (a.replace) {
        // {name, replace: {id, character, keep}}: another character plays an actor's part, with its motion.
        const { id, character, keep } = a.replace;
        const s0 = SC.read(configFile, a.name);
        const was = (s0.actors.find((x) => x.id === id) || {}).character;
        const carried = SC.carryTo(configFile, s0, id, character);
        const s = keep ? SC.apply(s0, { do: 'actor-dup', id, character, as: `${id}-${character}`.slice(0, 40).replace(/-+$/, ''), dx: Math.round(s0.width / 6) }) : SC.apply(s0, { do: 'actor-set', id, values: { character } });
        const n = SC.write(configFile, s);
        return json({ scenario: withNested(n), warnings: SC.check(configFile, n), carried, spare: !keep && was !== character ? SC.spareStandIn(configFile, was) : null });
      }
      if (a.remove) { require('child_process').execFileSync(process.execPath, [path.join(KIT, 'bin', 'rigkit.js'), 'scenario', 'rm', a.name, '--config', configFile]); return json({ ok: true }); }
      const s = a.scenario ? SC.normalize(a.scenario, a.name) : SC.apply(SC.read(configFile, a.name), a.op || {});
      s.name = a.name;
      const n = SC.write(configFile, s);
      return json({ scenario: withNested(n), warnings: SC.check(configFile, n) });
    }
    // The library: pictures and sounds every scenario can use (medialib.js).
    if (p === '/studio/scenario-library') {
      const L = require('./medialib');
      if (req.method === 'POST') {
        const raw = async () => new Promise((ok) => { const c = []; req.on('data', (d) => c.push(d)); req.on('end', () => ok(Buffer.concat(c))); });
        const act = q.get('do'), f = q.get('file');
        if (act === 'add') { const file = L.put(configFile, f, await raw()); return json({ file, ref: L.refOf(file) }); }
        if (act === 'replace') return json(L.replace(configFile, f, await raw(), q.get('from')));
        if (act === 'rm') return json({ file: L.remove(configFile, f) });
        if (act === 'share') { const file = L.share(configFile, q.get('name'), f); return json({ file, ref: L.refOf(file) }); }
        throw new Error('add, replace, share or rm');
      }
      return json({ ...L.list(configFile), at: '/' + rel(SC.dirOf(configFile)) + '/' });
    }
    if (p === '/studio/scenario-asset' && req.method === 'POST') {
      // A picture or sound for a scenario (raw body, ?name=&file=), into scenarios/<name>/.
      const name = q.get('name'), f = path.basename(String(q.get('file') || ''));
      SC.read(configFile, name);
      if (!/^[\w .()-]+\.(png|jpe?g|webp|svg|gif|mp3|wav|ogg|m4a)$/i.test(f)) throw new Error('a picture (png, jpg, webp, svg, gif) or a sound (mp3, wav, ogg, m4a)');
      const buf = await new Promise((ok) => { const c = []; req.on('data', (d) => c.push(d)); req.on('end', () => ok(Buffer.concat(c))); });
      fs.mkdirSync(SC.assetsOf(configFile, name), { recursive: true });
      fs.writeFileSync(path.join(SC.assetsOf(configFile, name), f), buf);
      return json({ file: f });
    }
    if (p === '/studio/scenario-assist' && req.method === 'POST') {
      // {name, message, history, expect}: the assistant's proposal for the scenario (not saved).
      const a = await body();
      const r = await OPS.askScenario(cfg, configFile, a.name, a.message, { history: a.history || [], expect: a.expect });
      if (r.scenario) r.scenario = withNested(r.scenario);
      return json(r);
    }
    if (p === '/studio/scenario-hatami') {
      // GET ?name= downloads the scenario as a .hatami (with what's inside and its characters; &characters=0 without);
      // POST the file to bring one in.
      if (req.method === 'POST') {
        const buf = await new Promise((ok) => { const c = []; req.on('data', (d) => c.push(d)); req.on('end', () => ok(Buffer.concat(c))); });
        const r = SC.importHatami(configFile, buf);
        return json({ ...r, warnings: SC.check(configFile, SC.read(configFile, r.main)) });
      }
      const r = SC.exportHatami(configFile, q.get('name'), { characters: q.get('characters') !== '0' });
      res.writeHead(200, { 'Content-Type': 'application/octet-stream', 'Content-Disposition': `attachment; filename="${r.file}"`, 'Cache-Control': 'no-store' });
      return res.end(r.data);
    }
    if (p === '/studio/scenario-html') {
      const s = SC.read(configFile, q.get('name'));
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', ...(q.get('download') ? { 'Content-Disposition': `attachment; filename="${s.name}.html"` } : {}) });
      return res.end(SC.html(configFile, s));
    }
    if (p === '/studio/scenario-video') {
      const s = SC.read(configFile, q.get('name'));
      const f = path.join(out, s.name + '.mp4');
      if (!fs.existsSync(f)) throw new Error('no video yet: make one with Export video');
      res.writeHead(200, { 'Content-Type': 'video/mp4', 'Cache-Control': 'no-store', 'Content-Length': fs.statSync(f).size, ...(q.get('download') ? { 'Content-Disposition': `attachment; filename="${s.name}.mp4"` } : {}) });
      return fs.createReadStream(f).pipe(res);
    }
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
      cmd = 'python3'; args = [drawPy, ...flags]; label = flags.includes('--preview') || flags.includes('--turn') ? `Previews of ${char.name}` : flags.includes('--parts') ? `From drawing: ${char.name}` : `Draw ${char.name}`;
    } else if (a.step === 'init') {
      const name = String(a.name || '').toLowerCase();
      if (!/^[a-z][a-z0-9-]{0,40}$/.test(name)) throw new Error('a name of lowercase letters, digits and -');
      if (fs.existsSync(path.join(cfgDir, 'characters', name))) throw new Error(`characters/${name} exists already`);
      cmd = process.execPath; args = [kit, 'init', name, ...(a.topdown ? ['--topdown'] : [])]; label = `New character ${name}`;
    } else if (a.step === 'scenario-video') {
      const SC = require('./scenario');
      SC.read(configFile, a.name);
      fs.mkdirSync(path.join(cfgDir, 'exports'), { recursive: true });
      cmd = process.execPath; args = [kit, 'scenario', 'export', a.name, '--mp4', path.join(cfgDir, 'exports', a.name + '.mp4'), '--config', configFile]; label = `Video of ${a.name}`;
    } else throw new Error('unknown step (build, rive, draw, init, scenario-video)');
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
    return json(OPS.previewsOf(char).map((x) => ({ name: x.name, url: '/' + rel(x.file), at: x.at })));
  }
  if (p === '/studio/characters') {
    return json(cfg.characters.map((ch) => {
      const dir = path.dirname(ch.rig);
      // rive: the project opted in to the Rive export (a fallback; the SVG art is the output).
      let label = ch.name; try { label = require('./naming').list({ cfg, cfgFile: configFile }, 'character').find((x) => x.key === ch.name).label; } catch (e) { /* the key */ }
      return { name: ch.name, label, dir: rel(dir), rig: rel(ch.rig), built: fs.existsSync(ch.rig), parts: fs.existsSync(path.join(dir, 'parts', 'layout.json')), draw: fs.existsSync(path.join(dir, 'draw.py')), rive: ch.rive != null ? !!ch.rive : !!cfg.rive };
    }));
  }
  const readBody = () => new Promise((ok) => { const c = []; req.on('data', (d) => c.push(d)); req.on('end', () => ok(Buffer.concat(c).toString('utf8'))); });
  // A part the drawing code renamed (redraw.js): POST {character, from, to} keeps its key.
  if (p === '/studio/relink') {
    if (req.method !== 'POST') throw new Error('POST it');
    const a = JSON.parse((await readBody()) || '{}');
    const ch = cfg.characters.find((c) => c.name === a.character);
    if (!ch) throw new Error('no such character');
    const r = require('./redraw').relink(ch, String(a.from || ''), String(a.to || ''));
    require('./actions').record(path.dirname(configFile), { type: 'relinked', character: ch.name, by: 'studio' });
    return json(r);
  }
  // Changing a key on purpose (naming.js, charkey.js): POST {kind, key, to, character?, ...}.
  if (p === '/studio/rekey') {
    if (req.method !== 'POST') throw new Error('POST it');
    const a = JSON.parse((await readBody()) || '{}');
    const r = require('./naming').rekey({ cfg, cfgFile: configFile }, a.kind, a.key, a.to, { character: a.character, expression: a.expression, scenario: a.scenario, behavior: a.behavior });
    require('./actions').record(path.dirname(configFile), { type: 'labels', character: a.kind === 'character' ? r.to : a.character || null, by: 'studio' });
    return json(r);
  }
  // Keys and labels (naming.js): GET every label (?character=), POST {kind, key, label, character?, ...} renames.
  if (p === '/studio/labels') {
    const N = require('./naming'), ctx = { cfg, cfgFile: configFile };
    if (req.method !== 'POST') return json(N.all(ctx, new URL(req.url, 'http://x').searchParams.get('character') || undefined));
    const a = JSON.parse((await readBody()) || '{}');
    const r = N.setLabel(ctx, a.kind, a.key, a.label == null ? '' : a.label, { character: a.character, expression: a.expression, scenario: a.scenario, behavior: a.behavior });
    require('./actions').record(path.dirname(configFile), { type: 'labels', character: a.character || null, by: 'studio' });
    return json(r);
  }
  // A project file's history (history.js): its edits; undo one, or go back to just after one.
  if (p === '/studio/history') {
    const HI = require('./history'), file = HI.fileFor(path.dirname(configFile));
    if (req.method !== 'POST') return json({ file: !!file, edits: file ? HI.run(file, ['list'], { limit: 60 }).data : [] });
    const a = JSON.parse((await readBody()) || '{}');
    const r = HI.run(file, a.undo != null ? ['undo', String(a.undo)] : ['back', String(a.back)], { by: 'studio' });
    return json({ text: r.text, data: r.data });
  }
  // Character versions: list, save, compare (two renders), restore.
  if (p === '/studio/versions') {
    const V = require('./versions'), pr = path.dirname(configFile);
    const a = req.method === 'POST' ? JSON.parse((await readBody()) || '{}') : { character: new URL(req.url, 'http://x').searchParams.get('character'), args: ['list'] };
    const r = await V.run(configFile, [String(a.character || ''), ...((a.args || ['list']).map(String))], { by: 'you', size: 360 });
    if ((a.args || [])[0] === 'restore') require('./actions').record(pr, { type: 'drawn', character: a.character, tab: 'parts', by: 'studio' });
    return json({ text: r.text, data: r.data, states: r.states, images: (r.images || []).map((b) => b.toString('base64')) });
  }
  // The project's settings (rigkit.project.json): the studio's setup/info dialog.
  if (p === '/studio/project' || p === '/studio/project/remove' || p === '/studio/project/start' || p === '/studio/keys') {
    const P = require('./project'), pr = path.dirname(configFile);
    const ctx = { config: configFile, root: pr, by: 'studio' };
    if (p === '/studio/project' && req.method !== 'POST') {
      // The variables the config (and its preset) define, for the Project tab: what each moves; settings.inputs says which are dropped.
      let variables = [];
      try {
        const c0 = load(configFile), base = typeof c0.inputs === 'function' ? c0.inputs({}) : c0.inputs || {};
        variables = Object.entries(base).map(([name, d]) => ({ name, kind: d.views ? 'view' : d.blend ? 'slider' : d.type === 'boolean' ? 'switch' : 'toggle', default: d.default,
          parts: [...new Set([...(d.toggle ? [...Object.keys(d.toggle.on || {}), ...Object.keys(d.toggle.off || {})] : []), ...(d.blend ? d.blend.poses.flatMap((x) => Object.keys(x)) : [])])] }));
      } catch (e) { /* no config yet */ }
      const pviews = P.viewsOf(configFile);
      return json({ views: pviews, viewSet: P.setOf(pviews), viewSets: require('./viewkinds').SETS, variables, exists: P.exists(configFile), settings: P.read(configFile) || {}, check: P.check(configFile), keys: P.keys(), harness: P.harnesses(pr), perspectives: P.PERSPECTIVES, file: path.basename(P.fileOf(configFile)), folder: (() => {
        // A project kept as one file is opened through its working copy (.rigkit/work): show the file's name.
        if (path.basename(pr) === 'work' && path.basename(path.dirname(pr)) === '.rigkit') { const d = path.dirname(path.dirname(pr)); const f = fs.readdirSync(d).find((x) => /\.barare$/i.test(x)); if (f) return f.replace(/\.barare$/i, ''); }
        return path.basename(pr);
      })() });
    }
    if (req.method !== 'POST') throw new Error('POST it');
    const a = JSON.parse((await readBody()) || '{}');
    if (p === '/studio/keys') return json(P.saveKey(pr, a.provider, a.value)); // the value is never sent back or logged
    if (p === '/studio/project/start') { const r = require('./newchar').start(configFile, String(a.character || '')); require('./actions').record(pr, { type: 'drawn', character: r.name, tab: 'parts', by: 'studio' }); return json(r); }
    if (p === '/studio/project/remove') { const r = P.removeCharacter(configFile, String(a.character || '')); require('./actions').record(pr, { type: 'removed', character: a.character, by: 'studio' }); return json(r); }
    const next = P.validate({ ...(P.read(configFile) || {}), ...(a.settings || {}) });
    const warn = P.warnings(configFile, next);
    if (warn.length && !a.confirm) return json({ warnings: warn, saved: false });
    const saved = P.write(configFile, next);
    require('./actions').record(pr, { type: 'project', by: 'studio' });
    return json({ saved: true, settings: saved, warnings: warn, check: P.check(configFile) });
  }
  // Which AI the studio uses (never the keys).
  if (p === '/studio/ai') {
    const A = require('./assistant');
    const G = require('./generate');
    const conf = source.generator(path.dirname(configFile));
    const gp = conf.command && G.PROVIDERS[conf.command];
    return json({
      chat: A.settings(cfg.chat),
      // What a "send it to the keys instead" would use (only when a key is set).
      keys: (() => { const k = A.withUse('keys', () => A.settings(cfg.chat)); return k.kind === 'provider' && k.ready ? (k.provider === 'openai' ? 'OpenAI' : 'Gemini') : null; })(),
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
      OPS.saveBehavior(e, a.doc);
      return json({ saved: rel(e.file), problems: BH.validate(a.doc, ctx) });
    }
    return json(await OPS.askBehavior(cfg, e, a.doc, a.message, { history: a.history || [], expect: a.expect }));
  }
  const m = p.match(/^\/studio\/([\w-]+)(?:\/(edits\/(?:pivots|poses|inputs|labels|paint)|assist|preview|parts-assist|partset|apply-anim|variant|shapekey|ours))?$/);
  const ch = m && cfg.characters.find((c) => c.name === m[1]);
  if (!ch) throw new Error('no such character');
  if (m[2] && m[2].startsWith('edits/')) {
    if (req.method !== 'POST') throw new Error('POST the edits');
    const f = E.write(ch, m[2].slice(6), JSON.parse((await readBody()) || '{}'));
    return json({ saved: f ? rel(f) : null });
  }
  if (!fs.existsSync(ch.rig)) throw new Error(`${rel(ch.rig)} doesn't exist yet: run the character's draw.py`);
  // The motion library's own clips: a biped preset state worked out for this character, as a proposal.
  if (m[2] === 'ours') {
    const q = new URL(req.url, 'http://x').searchParams;
    const name = String(q.get('state') || ''), as = String(q.get('as') || name);
    if (!/^[\w-]+$/.test(name) || !/^[\w-]+$/.test(as)) throw new Error('a state name');
    return json(require('./mocaplib').oursProposal(name, ch, readRig(ch), as));
  }
  // Animate's Apply: the assistant's proposal merged into the saved edits (ops.js, shared with rigkit ask --apply).
  if (m[2] === 'apply-anim') {
    if (req.method !== 'POST') throw new Error('POST it');
    const a = JSON.parse((await readBody()) || '{}');
    // note: save a version first (the motion library's Keep), so it can be undone from Versions too.
    if (a.note) { try { require('./versions').save(path.dirname(configFile), ch, { note: String(a.note).slice(0, 200), by: 'studio', auto: true }); } catch (e) { /* nothing to save yet */ } }
    const out = OPS.applyAnim(ch, a.proposal || {});
    if (a.note) require('./actions').record(path.dirname(configFile), { type: 'edited', character: ch.name, tab: 'animate', by: 'studio' });
    return json(out);
  }
  // Shape variants (a part's look for some states): make one (a copy of its
  // art) and show it in a state, show the drawing (option "drawn"), or drop it.
  // {file, option, state?, drop?} -> {name, group, option, created, state, variants}
  if (m[2] === 'variant') {
    if (req.method !== 'POST') throw new Error('POST it');
    const a = JSON.parse((await readBody()) || '{}');
    const file = String(a.file || ''), option = String(a.option || ''), state = a.state ? String(a.state) : null;
    let r;
    if (a.drop) r = { name: OPS.dropVariant(cfg, ch, file, option), dropped: true };
    else if (option === 'drawn') { if (!state) throw new Error('drawn: in which state?'); OPS.pickVariant(cfg, ch, file, 'drawn', state); r = { group: file, option, state }; }
    else r = OPS.makeVariant(cfg, ch, file, option, { state });
    return json({ ...r, variants: OPS.variantList(cfg, ch) });
  }
  // Key shapes (a dynamic layer's: shapekeys.js): make one (a copy of the
  // part's art, its points to move), drop one, or check one after an edit.
  // {file, key, drop?, check?} -> {name, keys, problem?}
  if (m[2] === 'shapekey') {
    if (req.method !== 'POST') throw new Error('POST it');
    const a = JSON.parse((await readBody()) || '{}');
    const file = String(a.file || ''), key = String(a.key || '');
    let r = {};
    if (a.drop) r = { name: OPS.dropKey(cfg, ch, file, key), dropped: true };
    else if (!a.check) r = OPS.makeKey(cfg, ch, file, key);
    // Whether it blends: the build's note about it, if any.
    const notes = [];
    readRig(ch, { warn: (m) => notes.push(m) });
    const problem = notes.find((n) => n.includes(`key shape "${key}"`)) || null;
    // In the studio's words: what's wrong (the studio gives its own advice).
    const count = problem && problem.match(/ has (\d+ shapes where the drawing has \d+)/);
    const diff = problem && problem.match(/doesn't match the drawing \((.*)\): move/);
    return json({ ...r, keys: OPS.keyList(cfg, ch), problem: !problem ? null : count ? `it has ${count[1]}` : diff ? `its points differ (${diff[1]})` : "it doesn't match the drawing" });
  }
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
    return json(await OPS.askParts(cfg, ch, a.message, { view: a.view, history: a.history || [], expect: a.expect }));
  }
  // A proposal (poses / inputs edits on top of the saved ones), unsaved: the
  // preview and the assistant's view of the character.
  let proposal = null;
  let ask = null;
  if (m[2] === 'preview' || m[2] === 'assist') {
    if (req.method !== 'POST') throw new Error('POST it');
    const a = JSON.parse((await readBody()) || '{}');
    if (m[2] === 'preview') proposal = a.proposal ? OPS.mergeAnim({ poses: E.read(ch, 'poses'), inputs: E.read(ch, 'inputs') }, a.proposal) : { poses: a.poses || {}, inputs: a.inputs || {} };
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
  // view: the view a state plays on (a stand-in when the one it asks for isn't drawn);
  // asked: the one it asks for; alias: a played part -> the part whose keys it plays.
  const states = R.states.map((s) => ({ name: s.name, frames: s.entry.frames, loop: s.entry.loop, view: s.view, asked: s.asked, alias: s.alias, parts: s.entry.parts }));
  const VK = require('./viewkinds');
  if (ask) return json(await OPS.askAnim(cfg, ch, ask.message, { history: ask.history || [], state: ask.state, expect: ask.expect })); // one paid call (ops.js)
  const riv = path.join(cfg.out, `${ch.name}.riv`);
  const riveUrl = fs.existsSync(riv) && riv.startsWith(root + path.sep) ? '/' + rel(riv) : null;
  return json({
    name: ch.name,
    art,
    pivots: pv,
    drawnPivots: pivotsOf(raw),
    views: Object.keys(rig.views),
    // What each view shows (front, quarter, side, back, down, up, downQuarter, upQuarter).
    viewKinds: Object.fromEntries(Object.keys(rig.views).map((v) => [v, VK.kindOf(v, setup.viewKinds || {})])),
    viewOf,
    tree,
    labels: require('./labels').all(rig, E.read(ch, 'labels')),
    // The labels of its animations and expressions (naming.js): what the studio shows; keys stay in files.
    names: (() => { try { const N = require('./naming'), all = N.all({ cfg, cfgFile: configFile }, ch.name); return { states: Object.fromEntries(all.state.map((x) => [x.key, x.label])), expressions: Object.fromEntries(all.expression.map((x) => [x.key, x.label])), options: all.option.reduce((o, x) => ((o[x.expression] = o[x.expression] || {})[x.key] = x.label, o), {}) }; } catch (e) { return { states: {}, expressions: {}, options: {} }; } })(),
    variants: OPS.variantList(cfg, ch),
    // Each part run's paths as drawn (before edits/paint.json), for Appearance.
    paths: require('./paint').list(readRig(ch, { paint: false })),
    states,
    // Which parts each input moves (the Animate pane shows an input only on the views it moves).
    inputParts: Object.fromEntries(Object.entries(R.inputs || {}).map(([n, d]) => [n, [...new Set([...(d.toggle ? [...Object.keys(d.toggle.on || {}), ...Object.keys(d.toggle.off || {})] : []), ...(d.blend ? (d.blend.poses || []).flatMap((x) => Object.keys(x || {})) : [])])]])),
    switches: Object.entries(setup.switches || {}).map(([name, d]) => ({ name, options: Object.keys(d.options), parts: d.options, ...(d.turn ? { turns: true } : {}), variant: OPS.variantList(cfg, ch).some((v) => v.group === name), byState: Object.fromEntries(R.names.map((n) => { const s = R.states.find((x) => x.name === n); return [n, (s && s.looks && s.looks[name]) || (setup.states[n] || {})[name] || d.default]; })) })),
    // Views copied from a drawn one (Rig adds and removes them).
    copies: Object.fromEntries(Object.entries(require('./views').read(E, ch)).map(([n, e]) => [n, { from: e.from }])),
    edits: { pivots: E.read(ch, 'pivots'), poses: E.read(ch, 'poses'), inputs: E.read(ch, 'inputs'), labels: E.read(ch, 'labels'), paint: E.read(ch, 'paint'), dir: rel(E.dirOf(ch)) },
    newStates: Object.keys(setup.states).filter((s) => !(s in setupFor(cfg, ch, { edits: false }).states)),
    riv: riveUrl,
    preview: !!proposal,
    scene: 'sha256:' + require('crypto').createHash('sha256').update(rml).digest('hex'),
  });
}

module.exports = { serve, projectEnv, normBase, accessCheck, findParts, findSources };
