// A new character in an existing project: rigkit's starter draw.py in
// characters/<name>/, the entry added to rigkit.config.js, and its first rig
// and parts drawn, so the studio can open it straight away. Used by
// `rigkit init`, the studio's New character and the rigkit_new_character tool.
'use strict';
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const KIT = path.join(__dirname, '..', '..');
const NAME = /^[a-z][a-z0-9-]{0,40}$/;

// characters/<name>/draw.py from the starter (side-on biped, or top-down).
function writeStarter(root, name, { topdown = false } = {}) {
  if (!NAME.test(name)) throw new Error('name it with lowercase letters, digits and -, starting with a letter');
  const charDir = path.join(root, 'characters', name);
  if (fs.existsSync(path.join(charDir, 'draw.py'))) throw new Error(`characters/${name}/draw.py already exists`);
  fs.mkdirSync(charDir, { recursive: true });
  // From the real folder: a path through a symlink (macOS /var) climbs wrong.
  const kitRel = path.relative(fs.realpathSync(charDir), fs.realpathSync(path.join(KIT, 'python'))).split(path.sep).join('/');
  const starter = fs.readFileSync(path.join(KIT, 'templates', topdown ? 'topdown.py' : 'draw.py'), 'utf8').replace(/__NAME__/g, name).replace(/__KIT_PYTHON__/g, kitRel);
  fs.writeFileSync(path.join(charDir, 'draw.py'), starter);
  return charDir;
}

// How the config requires a preset: 'rigkit/presets/x' when rigkit is
// installed in the project, else a path to it.
function presetRef(root, preset) {
  const abs = path.join(KIT, 'js', 'presets', preset);
  if (path.relative(path.join(root, 'node_modules', 'rigkit'), KIT) === '') return `rigkit/presets/${preset}`;
  const rel = path.relative(root, abs).split(path.sep).join('/');
  return rel.startsWith('../../..') ? abs : rel.startsWith('.') ? rel : './' + rel;
}

// The config line for it, at the end of `characters: [...]`. A config that
// lists names ('a', 'b') gets the name; one that lists objects gets
// { rig: ... }. Returns false when there's no such list to add to.
// extra: data fields to add to the entry (artboard, options), from a package.
function addToConfig(cfgFile, name, { topdown = false, extra = null } = {}) {
  const src = fs.readFileSync(cfgFile, 'utf8');
  const m = src.match(/characters\s*:\s*\[(\s*)/);
  if (!m) return false;
  const open = m.index + m[0].length - m[1].length - 1;
  // The matching ], past nested brackets, strings and comments.
  let depth = 0, end = -1;
  for (let k = open; k < src.length && end < 0; k++) {
    const c = src[k];
    if (c === '/' && src[k + 1] === '/') { k = src.indexOf('\n', k); if (k < 0) break; continue; }
    if (c === '/' && src[k + 1] === '*') { k = src.indexOf('*/', k) + 1; continue; }
    if (c === "'" || c === '"' || c === '`') { for (k++; k < src.length && src[k] !== c; k++) if (src[k] === '\\') k++; continue; }
    if ('[{('.includes(c)) depth++;
    else if (']})'.includes(c) && --depth === 0) end = k;
  }
  if (end < 0) return false;
  const body = src.slice(open + 1, end);
  const last = body.replace(/\s+$/, '');
  const names = /^\s*['"]/.test(body) || (!last.trim() && false);
  const multi = m[1].includes('\n');
  const indent = multi ? m[1].slice(m[1].lastIndexOf('\n') + 1) : '';
  const more = Object.entries(extra || {}).filter(([, v]) => v !== undefined && v !== null && !(typeof v === 'object' && !Object.keys(v).length)).map(([k, v]) => `, ${k}: ${JSON.stringify(v)}`).join('');
  const item = names ? `'${name}'` : `{ rig: 'characters/${name}/${name}.rig.json'${topdown ? `, ...require(${JSON.stringify(presetRef(path.dirname(cfgFile), 'topdown'))})` : ''}${more} }`;
  const sep = !last.trim() ? (multi ? '\n' + indent + '  ' : '') : last.endsWith(',') ? (multi ? '\n' + indent : ' ') : (multi ? ',\n' + indent : ', ');
  const tail = src.slice(open + 1 + last.length, end);
  const out = src.slice(0, open + 1) + last + sep + item + (multi && (!last.trim() || last.endsWith(',')) ? ',' : '') + tail + src.slice(end);
  fs.writeFileSync(cfgFile, out);
  return true;
}

// The whole thing. Returns { name, dir, added, log }.
function create(cfgFile, { name, topdown = false } = {}) {
  name = String(name || '').toLowerCase();
  const root = path.dirname(cfgFile);
  try { delete require.cache[require.resolve(cfgFile)]; } catch (e) { /* not loaded */ }
  const cfg = require('./config').load(cfgFile);
  if (cfg.characters.some((c) => c.name === name)) throw new Error(`there's a character called ${name} already`);
  const dir = writeStarter(root, name, { topdown });
  const added = addToConfig(cfgFile, name, { topdown });
  try { delete require.cache[require.resolve(cfgFile)]; } catch (e) { /* not loaded */ }
  const py = path.join(dir, 'draw.py');
  const log = [];
  for (const flags of [[], ['--parts']]) {
    const r = spawnSync('python3', [py, ...flags], { cwd: root, encoding: 'utf8' });
    log.push((r.stdout || '') + (r.stderr || ''));
    if (r.status !== 0) throw new Error(`draw.py failed: ${(r.stderr || r.error || '').toString().slice(-400)}`);
  }
  const note = added ? placeRig(cfgFile, name, dir) : null;
  return { name, dir: path.relative(root, dir).split(path.sep).join('/'), added, log: log.join('').trim(), ...(note ? { notes: [note] } : {}) };
}

// A project whose config builds entries from a pattern (a list of names
// mapped to { rig: `characters/${n}/${n}.game.rig.json` }) expects the rig at
// its own path: put a copy there. -> a note, or null when nothing was needed.
function placeRig(cfgFile, name, dir) {
  try { delete require.cache[require.resolve(cfgFile)]; } catch (e) { /* not loaded */ }
  let ch;
  try { ch = require('./config').load(cfgFile).characters.find((c) => c.name === name); } catch (e) { return null; }
  const have = path.join(dir, `${name}.rig.json`);
  if (!ch || !ch.rig || path.resolve(ch.rig) === path.resolve(have) || fs.existsSync(ch.rig) || !fs.existsSync(have)) return null;
  fs.mkdirSync(path.dirname(ch.rig), { recursive: true });
  fs.copyFileSync(have, ch.rig);
  const rel = path.relative(path.dirname(cfgFile), ch.rig).split(path.sep).join('/');
  return `This project's config names ${name}'s rig ${rel}, so its rig was copied there. If this project makes that file from ${name}.rig.json some other way, redo it that way.`;
}

module.exports = { writeStarter, addToConfig, create, placeRig, NAME };
