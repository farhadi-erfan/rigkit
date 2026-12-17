// The project's actions, shared by the studio's routes and the MCP tools, so
// both sides do the same thing and every open page hears about it.
//
// Each action records what it did in <project>/.rigkit/changes.jsonl
// ({at, type, character, dir, by, ...}). The studio's live stream
// (serve.js liveEvents) reads new lines and sends them to its pages, whichever
// process made the change: the studio itself, `rigkit mcp` over stdio, or the
// studio's own /mcp endpoint.
//
// types: character (made), generated (gallery run), chosen (the image to draw
// from), reference (a view set up to draw over in Parts), marked (notes/picks).
'use strict';
const fs = require('fs');
const path = require('path');

const KEEP = 400; // lines kept in the change log

function logFile(root) { return path.join(root, '.rigkit', 'changes.jsonl'); }

// Append one change; the log is trimmed now and then.
function record(root, change) {
  const f = logFile(root);
  fs.mkdirSync(path.dirname(f), { recursive: true });
  const line = JSON.stringify({ at: Date.now(), ...change });
  fs.appendFileSync(f, line + '\n');
  try {
    if (fs.statSync(f).size > 200000) fs.writeFileSync(f, fs.readFileSync(f, 'utf8').trim().split('\n').slice(-KEEP).join('\n') + '\n');
  } catch (e) { /* another writer trimmed it */ }
  return JSON.parse(line);
}

// Changes after byte offset `from`: -> {changes, offset}. A log trimmed since
// (shorter than from) is read from the start.
function since(root, from = 0) {
  const f = logFile(root);
  let size = 0;
  try { size = fs.statSync(f).size; } catch (e) { return { changes: [], offset: 0 }; }
  if (size < from) from = 0;
  if (size === from) return { changes: [], offset: size };
  const fd = fs.openSync(f, 'r');
  try {
    const buf = Buffer.alloc(size - from);
    fs.readSync(fd, buf, 0, buf.length, from);
    const text = buf.toString('utf8');
    const end = text.lastIndexOf('\n') + 1; // a half-written last line waits
    const changes = text.slice(0, end).split('\n').filter(Boolean).map((l) => { try { return JSON.parse(l); } catch (e) { return null; } }).filter(Boolean);
    return { changes, offset: from + Buffer.byteLength(text.slice(0, end)) };
  } finally { fs.closeSync(fd); }
}
function end(root) { try { return fs.statSync(logFile(root)).size; } catch (e) { return 0; } }

// ---- the actions --------------------------------------------------------------
// ctx: {config (rigkit.config.js path), root (project folder), by ('studio' | 'mcp' | 'cli')}

// character: its name, or its folder (relative to the project, or absolute).
function charOf(ctx, character) {
  if (!ctx.config) throw new Error('no rigkit.config.js');
  delete require.cache[require.resolve(ctx.config)];
  const cfg = require('./config').load(ctx.config);
  const want = path.resolve(ctx.root, String(character));
  const ch = cfg.characters.find((c) => c.name === character || path.dirname(c.rig) === want);
  if (!ch) throw new Error(`no character "${character}" (${cfg.characters.map((c) => c.name).join(', ')})`);
  const dir = path.dirname(ch.rig);
  return { ch, name: ch.name, dir, rel: path.relative(ctx.root, dir).split(path.sep).join('/') };
}
// A Generate folder: a character's folder, or (for Generate without a config
// entry) a folder under the project.
function sourceDir(ctx, character) {
  try { return charOf(ctx, character); } catch (e) {
    const dir = path.resolve(ctx.root, String(character));
    if (!fs.existsSync(dir) || !fs.statSync(dir).isDirectory()) throw e;
    return { ch: null, name: path.basename(dir), dir, rel: path.relative(ctx.root, dir).split(path.sep).join('/') };
  }
}

function newCharacter(ctx, { name, kind = null } = {}) {
  const r = require('./newchar').create(ctx.config, { name, topdown: kind === 'topdown' }); // otherwise the project's views
  record(ctx.root, { type: 'character', character: r.name, dir: r.dir, kind, by: ctx.by });
  return r;
}

// A character as a .golzar package, and one brought in from a package.
function exportChar(ctx, { character, history = true } = {}) {
  const c = charOf(ctx, character), cfg = require('./config').load(ctx.config);
  return require('./golzar').exportChar(cfg, c.ch, { history });
}
function importChar(ctx, data, { name } = {}) {
  const r = require('./golzar').importPackage(ctx.config, data, { name });
  record(ctx.root, { type: 'character', character: r.name, dir: r.dir, kind: r.setup, imported: true, by: ctx.by });
  return r;
}

// The image provider: the one asked for, the project's configured one, else a
// ready paid one (OpenAI, Gemini), else whatever is ready.
function providerFor(dir, asked) {
  const S = require('./source'), G = require('./generate');
  const conf = S.generator(dir);
  G.loadEnv(conf.root);
  if (asked) return asked;
  if (conf.command && G.PROVIDERS[conf.command]) return conf.command;
  const ready = G.available().filter((p) => p.ready);
  const p = (ready.find((x) => x.paid) || ready[0] || {}).name;
  if (!p) throw new Error('no image provider is ready: set OPENAI_API_KEY or GEMINI_API_KEY in the project’s .env');
  return p;
}

// A style reference from a link (or a file on this machine), kept in the
// character's references with where it came from; the chosen image stays.
async function importRef(ctx, { character, url, file, note, licence } = {}) {
  const c = sourceDir(ctx, character);
  const S = require('./source');
  let r;
  if (url) r = await S.importUrl(c.dir, url, { note, licence, asReference: true, maxMB: 30 });
  else if (file) { const abs = require('path').resolve(ctx.root, file); if (!require('fs').existsSync(abs)) throw new Error(`no file ${file}`); r = { record: S.importMedia(c.dir, abs, require('path').basename(abs), { note, licence, asReference: true }), note: '' }; }
  else throw new Error('give a url or a file');
  const ref = r.record.refs[r.record.refs.length - 1];
  record(ctx.root, { type: 'imported', character: c.name, dir: c.rel, file: ref.file, by: ctx.by });
  return { ref, note: r.note };
}
async function generate(ctx, { character, prompt, count = 1, provider, model, reference = null, turnaround, agent = null } = {}) {
  const c = sourceDir(ctx, character);
  const S = require('./source');
  if (reference === true) reference = 'base';
  if (Array.isArray(reference)) reference = reference.map((r) => (r === true ? 'base' : r)).filter(Boolean);
  // A command set as `generate` in the config runs as configured; else a provider.
  const own = !provider && S.generator(c.dir).command;
  const g = await S.generate(c.dir, { prompt, count, reference, turnaround, model, agent, provider: agent || own ? provider : providerFor(c.dir, provider) });
  record(ctx.root, { type: 'generated', character: c.name, dir: c.rel, id: g.id, count: g.files.length, provider: g.provider, by: ctx.by });
  return g;
}

function choose(ctx, { character, pick }) {
  const c = sourceDir(ctx, character);
  require('./source').choose(c.dir, pick);
  record(ctx.root, { type: 'chosen', character: c.name, dir: c.rel, pick, by: ctx.by });
}

// Set up one view of the chosen image (or `pick`) as what Parts draws over.
function reference(ctx, { character, view = null, column = null, row = null, crop = null, pick = null, stage } = {}) {
  const c = sourceDir(ctx, character);
  const S = require('./source');
  if (pick) S.choose(c.dir, pick);
  const frac = (v) => (typeof v === 'string' && /^\d+\/\d+$/.test(v) ? v.split('/').map(Number) : Array.isArray(v) ? v.map(Number) : null);
  const u = S.use(c.dir, { view, column: frac(column), row: frac(row), crop: Array.isArray(crop) ? crop.map(Number) : null, ...(stage ? { stage } : {}) });
  view = u.view || view;
  record(ctx.root, { type: 'reference', character: c.name, dir: c.rel, view, by: ctx.by });
  return u;
}

function mark(ctx, { character, id, notes, picked }) {
  const c = sourceDir(ctx, character);
  require('./source').mark(c.dir, id, { notes, picked });
  record(ctx.root, { type: 'marked', character: c.name, dir: c.rel, id, by: ctx.by });
}

module.exports = { importRef, record, since, end, logFile, charOf, sourceDir, providerFor, newCharacter, exportChar, importChar, generate, choose, reference, mark };
