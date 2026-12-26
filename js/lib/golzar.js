// One character as one file: a .golzar package, in the same container as a
// project file (SQLite, barare.js), so importing and exporting is copying
// entries. Older .golzar files (plain zips) still import. It carries the editable character — draw.py, its rig, parts, studio
// edits, poses, behavior — its config entry, and, with history, everything
// that led to it: the Generate gallery (prompts, test generations, imported
// inspirations) and the assistant chats. Build outputs (the animated SVG, the
// optional .riv) stay out: the project that imports it builds them.
//   export: rigkit export <char> [--out f.golzar] [--no-history]
//   import: rigkit import <f.golzar|.zip> [--name n]
'use strict';
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const { spawnSync } = require('child_process');

const KIT = path.join(__dirname, '..', '..');
const FORMAT = 1;

// ---- a minimal zip (deflate), enough for packages -----------------------
const CRC = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
function crc32(buf) { let c = 0xffffffff; for (let i = 0; i < buf.length; i++) c = CRC[(c ^ buf[i]) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; }

function zip(files) { // files: [{name, data: Buffer}]
  const parts = [], central = [];
  const t = new Date(), dosTime = (t.getHours() << 11) | (t.getMinutes() << 5) | (t.getSeconds() >> 1), dosDate = ((t.getFullYear() - 1980) << 9) | ((t.getMonth() + 1) << 5) | t.getDate();
  let off = 0;
  for (const f of files) {
    const name = Buffer.from(f.name, 'utf8'), raw = f.data, crc = crc32(raw);
    const packed = zlib.deflateRawSync(raw), store = packed.length >= raw.length, body = store ? raw : packed;
    const h = Buffer.alloc(30);
    h.writeUInt32LE(0x04034b50, 0); h.writeUInt16LE(20, 4); h.writeUInt16LE(0x0800, 6); h.writeUInt16LE(store ? 0 : 8, 8); h.writeUInt16LE(dosTime, 10); h.writeUInt16LE(dosDate, 12);
    h.writeUInt32LE(crc, 14); h.writeUInt32LE(body.length, 18); h.writeUInt32LE(raw.length, 22); h.writeUInt16LE(name.length, 26);
    parts.push(h, name, body);
    const c = Buffer.alloc(46);
    c.writeUInt32LE(0x02014b50, 0); c.writeUInt16LE(20, 4); c.writeUInt16LE(20, 6); c.writeUInt16LE(0x0800, 8); c.writeUInt16LE(store ? 0 : 8, 10); c.writeUInt16LE(dosTime, 12); c.writeUInt16LE(dosDate, 14);
    c.writeUInt32LE(crc, 16); c.writeUInt32LE(body.length, 20); c.writeUInt32LE(raw.length, 24); c.writeUInt16LE(name.length, 28); c.writeUInt32LE(off, 42);
    central.push(c, name);
    off += h.length + name.length + body.length;
  }
  const cd = Buffer.concat(central), end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(files.length, 8); end.writeUInt16LE(files.length, 10);
  end.writeUInt32LE(cd.length, 12); end.writeUInt32LE(off, 16);
  return Buffer.concat([...parts, cd, end]);
}

function unzip(buf) { // -> [{name, data}]
  let e = buf.length - 22;
  while (e >= 0 && buf.readUInt32LE(e) !== 0x06054b50) e--;
  if (e < 0) throw new Error('not a zip or .golzar file');
  const n = buf.readUInt16LE(e + 10);
  let p = buf.readUInt32LE(e + 16);
  const out = [];
  for (let i = 0; i < n; i++) {
    if (buf.readUInt32LE(p) !== 0x02014b50) throw new Error('a damaged zip');
    const method = buf.readUInt16LE(p + 10), size = buf.readUInt32LE(p + 20), nl = buf.readUInt16LE(p + 28), xl = buf.readUInt16LE(p + 30), cl = buf.readUInt16LE(p + 32), at = buf.readUInt32LE(p + 42);
    const name = buf.slice(p + 46, p + 46 + nl).toString('utf8');
    p += 46 + nl + xl + cl;
    if (name.endsWith('/')) continue;
    const ln = buf.readUInt16LE(at + 26), lx = buf.readUInt16LE(at + 28), body = buf.slice(at + 30 + ln + lx, at + 30 + ln + lx + size);
    if (method !== 0 && method !== 8) throw new Error(`${name}: a zip compression rigkit can't read (use deflate)`);
    out.push({ name, data: method === 8 ? zlib.inflateRawSync(body) : body });
  }
  return out;
}

// ---- what goes in --------------------------------------------------------
const SKIP = (rel) => /(^|\/)(__pycache__|\.DS_Store)(\/|$)/.test(rel) || /^preview-[\w-]+\.png$/.test(rel) || require('./secrets').isSecret(rel);

function walk(dir, base = dir, out = []) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const abs = path.join(dir, e.name), rel = path.relative(base, abs).split(path.sep).join('/');
    if (SKIP(rel)) continue;
    if (e.isDirectory()) walk(abs, base, out); else if (e.isFile()) out.push(rel);
  }
  return out;
}

// Which setup a rig is: top-down when a view is seen from above (down, up or
// a diagonal), by kind; kinds: the character's own (setup.viewKinds).
function setupOf(rigFile, kinds = {}) {
  const VK = require('./viewkinds');
  try { const v = Object.keys(JSON.parse(fs.readFileSync(rigFile, 'utf8')).views || {}); return v.some((x) => VK.TOPDOWN.includes(VK.kindOf(x, kinds))) ? 'topdown' : 'side'; } catch (e) { return 'side'; }
}
// Its views by kind: {view: kind}.
function kindsOf(rigFile, kinds = {}) {
  const VK = require('./viewkinds');
  try { return Object.fromEntries(Object.keys(JSON.parse(fs.readFileSync(rigFile, 'utf8')).views || {}).map((v) => [v, VK.kindOf(v, kinds)])); } catch (e) { return {}; }
}

// The JSON-safe part of a config entry (functions and the preset's own
// states can't travel; the preset is noted as `setup`).
function plain(v, drop, at) {
  if (typeof v === 'function') { drop.push(at); return undefined; }
  if (Array.isArray(v)) return v.map((x, i) => plain(x, drop, `${at}[${i}]`));
  if (v && typeof v === 'object') { const o = {}; for (const [k, x] of Object.entries(v)) { const y = plain(x, drop, at ? `${at}.${k}` : k); if (y !== undefined) o[k] = y; } return o; }
  return v;
}

// Messages from the project-wide coordinator chat about this character.
function coordinatorFor(root, name) {
  try { return (require('./state').get(root, 'coordinator', []) || []).filter((m) => m.character === name); } catch (e) { return []; }
}

function exportChar(cfg, ch, { history = true } = {}) {
  const dir = path.dirname(ch.rig), name = ch.name;
  const files = walk(dir).filter((f) => history || !/^source\//.test(f));
  const drop = [];
  const entry = plain({ artboard: ch.artboard, options: ch.options }, drop, '');
  const manifest = {
    golzar: FORMAT, name, setup: setupOf(ch.rig), rig: path.basename(ch.rig),
    views: Object.keys(JSON.parse(fs.readFileSync(ch.rig, 'utf8')).views || {}),
    kinds: kindsOf(ch.rig, (() => { try { return require('./config').setupFor(cfg, ch).viewKinds || {}; } catch (e) { return {}; } })()),
    entry, dropped: drop, history, made: new Date().toISOString(),
    rigkit: (() => { try { return require(path.join(KIT, 'package.json')).version; } catch (e) { return null; } })(),
    files: files.length,
  };
  const zipFiles = [{ name: 'golzar.json', data: Buffer.from(JSON.stringify(manifest, null, 2)) }];
  for (const f of files) zipFiles.push({ name: `character/${f}`, data: fs.readFileSync(path.join(dir, f)) });
  if (history) {
    const coord = coordinatorFor(cfg.root, name);
    if (coord.length) zipFiles.push({ name: 'history/coordinator.json', data: Buffer.from(JSON.stringify(coord, null, 2)) });
  }
  return { file: `${name}.golzar`, data: pack(zipFiles, { kind: 'golzar', name }), manifest };
}

// ---- the container ----------------------------------------------------------
// Entries [{name, data}] as one package file's bytes (a project-file container
// with kind: golzar, modiri, hatami, ezati or ayish).
function pack(entries, { kind = 'golzar', name } = {}) {
  const B = require('./barare'), os = require('os');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rigkit-pack-')), f = path.join(dir, `p.${kind}`);
  try {
    const p = B.open(f, { create: true, name });
    p.meta('kind', kind);
    p.tx(() => { for (const e of entries) p.put(e.name, e.data, { by: 'export' }); });
    p.close();
    return fs.readFileSync(f);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
}
// A package file's entries [{name, data}], from the container or an older zip -> {kind, files}.
function entries(buf) {
  const B = require('./barare'), os = require('os');
  if (!buf.subarray(0, 16).equals(Buffer.from('SQLite format 3\0'))) return { kind: 'golzar', files: unzip(buf) };
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rigkit-pack-')), f = path.join(dir, 'p.pkg');
  try {
    fs.writeFileSync(f, buf);
    const p = B.open(f);
    const out = { kind: p.meta('kind') || 'project', files: p.list().map((e) => ({ name: e.path, data: p.blob(e.hash) })) };
    p.close();
    return out;
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
}

// ---- import ----------------------------------------------------------------
function readPackage(buf) {
  const pk = entries(buf);
  if (pk.kind !== 'golzar') throw new Error(`this is a ${pk.kind === 'project' ? 'whole project (.barare)' : `.${pk.kind}`} file, not a character (.golzar)`);
  const files = pk.files, m = files.find((f) => f.name === 'golzar.json');
  if (!m) throw new Error('no golzar.json inside: not a rigkit character package');
  const manifest = JSON.parse(m.data.toString('utf8'));
  if (!manifest.golzar || manifest.golzar > FORMAT) throw new Error(`a package from a newer rigkit (format ${manifest.golzar}): update rigkit`);
  return { manifest, files };
}


// Point a draw.py at the given rigkit python folder (and a new name).
function repoint(py, kitPython, name, old) {
  if (!fs.existsSync(py)) return;
  const kitRel = path.relative(fs.realpathSync(path.dirname(py)), fs.realpathSync(kitPython)).split(path.sep).join('/');
  let src = fs.readFileSync(py, 'utf8');
  // the folder it adds to sys.path, whether written as '../../python' or '..', '..', 'python'
  src = src.replace(/(sys\.path\.insert\(0,\s*os\.path\.join\(os\.path\.dirname\(os\.path\.abspath\(__file__\)\),\s*)[^)]*\)/, `$1'${kitRel}')`);
  if (name !== old) src = src.replace(new RegExp(`Character\\((['"])${old}\\1`), `Character('${name}'`);
  fs.writeFileSync(py, src);
}

// Import a package. Where its files go comes from this project's config (the
// entry is added first, so the project's own naming decides). A package drawn
// for this project's setup comes in as the character, drawn and made with the
// project's build step. One drawn for another setup (or with no drawing,
// only inspirations) comes in with this project's views left to draw: its
// drawing is kept whole in imported/, and its preview (every view) joins the
// character's references, to view, copy from, or hand the assistant.
function importPackage(cfgFile, buf, { name: want } = {}) {
  const NC = require('./newchar'), P = require('./project');
  const root = path.dirname(cfgFile);
  const { manifest, files } = readPackage(buf);
  const name = String(want || manifest.name).toLowerCase();
  if (!NC.NAME.test(name)) throw new Error('name it with lowercase letters, digits and -, starting with a letter');
  try { delete require.cache[require.resolve(cfgFile)]; } catch (e) { /* not loaded */ }
  const cfg = require('./config').load(cfgFile);
  if (cfg.characters.some((c) => c.name === name)) throw new Error(`there's a character called ${name} already: import it with another name`);
  const here = P.setupOfProject(cfgFile);
  const hasDrawing = !!manifest.rig && files.some((f) => f.name === 'character/draw.py');
  const fits = hasDrawing && (!here || here === 'mixed' || here === manifest.setup);
  const setup = fits ? manifest.setup : (here === 'topdown' ? 'topdown' : 'side');
  const before = fs.readFileSync(cfgFile, 'utf8');
  const added = NC.addToConfig(cfgFile, name, { topdown: setup === 'topdown', extra: fits ? manifest.entry : null });
  try {
    const w = added ? NC.where(cfgFile, name) : null;
    const dir = w ? w.dir : path.join(root, 'characters', name);
    if (fs.existsSync(path.join(dir, 'draw.py')) || fs.existsSync(path.join(dir, 'imported'))) throw new Error(`${path.relative(root, dir)} has a character in it already`);
    const into = fits ? dir : path.join(dir, 'imported');
    const old = manifest.name;
    for (const f of files) {
      if (!f.name.startsWith('character/')) continue;
      let rel = f.name.slice('character/'.length);
      if (rel.includes('..') || path.isAbsolute(rel)) throw new Error(`a file path that leaves the folder: ${rel}`);
      // Its rig files take the new name (<old>.rig.json, <old>.game.rig.json …); draw.py redraws <name>.rig.json.
      if (fits && name !== old && !rel.includes('/') && rel.startsWith(old + '.') && rel.endsWith('.rig.json')) rel = name + rel.slice(old.length);
      const abs = path.join(fits || !rel.startsWith('source/') ? into : dir, rel);
      fs.mkdirSync(path.dirname(abs), { recursive: true });
      fs.writeFileSync(abs, f.data);
    }
    // draw.py: point it at this project's rigkit (installed, vendored, or
    // rigkit's own repo), else the one running this.
    const own = [['node_modules', 'rigkit'], ['vendor', 'rigkit'], []].map((q) => path.join(root, ...q, 'python')).find((q) => fs.existsSync(path.join(q, 'rigkit', '__init__.py'))) || path.join(KIT, 'python'); // a complete copy, not an empty folder
    repoint(path.join(into, 'draw.py'), own, fits ? name : old, old);
    // The coordinator's messages about it join this project's coordinator chat.
    const coord = files.find((f) => f.name === 'history/coordinator.json');
    if (coord) {
      const add = JSON.parse(coord.data.toString('utf8')).map((m) => ({ ...m, character: name, imported: true }));
      require('./state').change(root, 'coordinator', (have) => [...(Array.isArray(have) ? have : []), ...add], []);
    }
    const notes = [], log = [];
    if (fits) {
      log.push(NC.draw(root, path.join(dir, 'draw.py')));
      if (added) { const f = NC.finish(cfgFile, name); if (f.log) log.push(f.log); notes.push(...f.notes); }
    } else {
      const rd = (q) => path.relative(root, q).split(path.sep).join('/');
      if (hasDrawing) {
        // Its preview (every view side by side) as a reference, to look at.
        // --turn: preview-turn.png, every view side by side; else one preview per view.
        let r = spawnSync('python3', [path.join(into, 'draw.py'), '--turn'], { cwd: into, encoding: 'utf8' });
        let shots = ['preview-turn.png'].map((q) => path.join(into, q)).filter((q) => fs.existsSync(q));
        if (!shots.length) {
          r = spawnSync('python3', [path.join(into, 'draw.py'), '--preview'], { cwd: into, encoding: 'utf8' });
          shots = fs.readdirSync(into).filter((q) => /^preview-.*\.png$/.test(q)).map((q) => path.join(into, q));
        }
        if (r.status === 0 && shots.length) {
          for (const shot of shots) require('./source').importMedia(dir, shot, `imported-${manifest.setup}-${path.basename(shot).replace(/^preview-/, '')}`, { asReference: true, note: `From ${old}.golzar: its ${manifest.setup} drawing (${manifest.views.join(', ')}), for another setup than this project's. The drawing itself is in ${rd(into)}: copy views or parts from it, or redraw from this.` });
        } else notes.push(`Couldn't render its ${manifest.setup} views to look at: ${(r.stderr || '').slice(-200)}`);
        notes.push(`${name} came drawn for ${manifest.setup} (${manifest.views.join(', ')}); this project is ${here}. It's added with this project's views left to draw. Its ${manifest.setup} drawing is kept in ${rd(into)}, and a picture of it is in its references.`);
      } else notes.push(`${name} came with inspirations only (no drawing): they're in its references, and its views are left to draw.`);
      notes.push(added ? P.rigNote(cfgFile, NC.where(cfgFile, name)) : '');
    }
    // Its views against the project's, by kind: what's left to draw, and what the project won't show.
    if (hasDrawing && (manifest.views || []).length) {
      const VK = require('./viewkinds');
      const have = manifest.kinds || Object.fromEntries(manifest.views.map((v) => [v, VK.kindOf(v)]));
      const haveK = new Set(Object.values(have));
      const want = P.viewsOfRoot(root);
      const lack = want.filter((v) => !haveK.has(v.kind) && !(manifest.views || []).includes(v.name));
      const extra = Object.entries(have).filter(([v, k]) => !want.some((w) => w.kind === k || w.name === v)).map(([v]) => v);
      if (lack.length) notes.push(`It has ${manifest.views.join(', ')}; this project also wants ${lack.map((v) => v.name).join(', ')}, left to draw (animations made for ${lack.length > 1 ? 'them play' : 'it plays'} on the nearest view it has until then).`);
      if (extra.length) notes.push(`Its ${extra.join(', ')} view${extra.length > 1 ? 's aren\'t' : ' isn\'t'} one of this project's views: kept, but the project's check won't ask for ${extra.length > 1 ? 'them' : 'it'}.`);
    }
    if ((manifest.dropped || []).length) notes.push(`Not carried over from its config entry (code, not data): ${manifest.dropped.join(', ')}.`);
    if (!added) notes.push(`Add it to rigkit.config.js yourself, then rigkit project check.`);
    return { name, dir: path.relative(root, dir).split(path.sep).join('/'), setup: manifest.setup, fits, history: !!manifest.history, added, notes: notes.filter(Boolean), log: log.join('\n').trim() };
  } catch (e) {
    fs.writeFileSync(cfgFile, before); // nothing half-added to the config
    throw e;
  }
}

// ---- the assistant chats, kept so they survive a reload and travel ------
// Per character in source/chats.json ({areas: {parts, animate, generate}});
// the project-wide coordinator in the project's state database (each message
// names the character it was about).
const tidy = (list) => (Array.isArray(list) ? list : []).slice(-200).map(({ live, ...m }) => m);
function saveChats(root, charDir, { areas, coordinator } = {}) {
  if (charDir && areas) {
    const f = path.join(charDir, 'source', 'chats.json');
    const keep = {}; for (const [k, v] of Object.entries(areas)) if (Array.isArray(v) && v.length) keep[k] = tidy(v);
    if (Object.keys(keep).length || fs.existsSync(f)) { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, JSON.stringify({ areas: keep }, null, 2)); }
  }
  if (Array.isArray(coordinator)) {
    // An agent's messages (rigkit_agent_say) the page hasn't shown yet stay.
    const ids = new Set(coordinator.map((m) => m && m.id).filter(Boolean));
    require('./state').change(root, 'coordinator', (had) => tidy([...coordinator, ...(Array.isArray(had) ? had : []).filter((m) => m.said && m.id && !ids.has(m.id))]), []);
  }
}
// A message from the agent into the coordinator chat (rigkit_agent_say).
function say(root, { text, character, choices, images } = {}) {
  if (typeof text !== 'string' || !text.trim()) throw new Error('say needs a message');
  const m = { role: 'ai', text: text.slice(0, 4000), character: character || null, choices: (Array.isArray(choices) ? choices : []).slice(0, 4).map(String), images: (Array.isArray(images) ? images : []).slice(0, 12), id: 's' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6), said: true, at: Date.now() };
  require('./state').change(root, 'coordinator', (list) => [...(Array.isArray(list) ? list : []), m], []);
  return m;
}
function loadChats(root, charDir) {
  const read = (f, d) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch (e) { return d; } };
  return { areas: charDir ? read(path.join(charDir, 'source', 'chats.json'), { areas: {} }).areas || {} : {}, coordinator: (() => { try { return require('./state').get(root, 'coordinator', []) || []; } catch (e) { return []; } })() };
}

module.exports = { exportChar, importPackage, readPackage, pack, entries, zip, unzip, setupOf, saveChats, loadChats, say };
