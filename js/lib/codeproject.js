// A code project (an app that uses rigkit, with source of its own) moved into
// a project file: which of its files are rigkit's to keep there (the settings
// and what they require, characters, scenarios, behaviors; not the app's code),
// and where its built output goes (art, the runtime, the behavior module),
// which the working copy links to the real places so the app gets every build.
'use strict';
const fs = require('fs');
const path = require('path');

const CODE = ['src', 'app', 'lib', 'public', 'pages', 'index.html', 'vite.config.js', 'vite.config.ts', 'next.config.js', 'tsconfig.json', 'manifest.json'];

function isCodeProject(folder) {
  let pkg; try { pkg = JSON.parse(fs.readFileSync(path.join(folder, 'package.json'), 'utf8')); } catch (e) { return false; }
  return pkg.name !== 'rigkit' && CODE.some((f) => fs.existsSync(path.join(folder, f)));
}

// The settings and the project's own scripts they require (followed), as paths in the folder.
function required(folder, start = 'rigkit.config.js') {
  const out = new Set(), todo = [start];
  while (todo.length) {
    const rel = todo.pop();
    if (out.has(rel) || !fs.existsSync(path.join(folder, rel))) continue;
    out.add(rel);
    if (!/\.c?js$/.test(rel)) continue;
    for (const m of fs.readFileSync(path.join(folder, rel), 'utf8').matchAll(/require\((['"])(\.[^'"]*)\1\)/g)) {
      const abs = path.resolve(folder, path.dirname(rel), m[2]);
      const hit = [abs, `${abs}.js`, `${abs}.cjs`, `${abs}.json`, path.join(abs, 'index.js')].find((f) => fs.existsSync(f) && fs.statSync(f).isFile());
      const inside = hit && path.relative(folder, hit).split(path.sep).join('/');
      if (inside && !inside.startsWith('..') && !/(^|\/)node_modules\//.test(inside)) todo.push(inside);
    }
  }
  return out;
}

const APP = /^(src|app|lib|public|pages)\//; // the app's own code: used by the settings, but the app's to keep

// The app's own scripts the settings require, missing from the working copy
// but there in the project's folder: linked, so there's one version of each.
function borrowed(work, top) {
  const out = new Set(), seen = new Set(), todo = ['rigkit.config.js'];
  while (todo.length) {
    const rel = todo.pop();
    const from = [work, top].map((d) => path.join(d, rel)).find((f) => fs.existsSync(f));
    if (seen.has(rel) || !from) continue;
    seen.add(rel);
    if (APP.test(rel)) { out.add(rel); continue; } // what it requires itself is found from its real place
    if (!/\.c?js$/.test(rel)) continue;
    for (const m of fs.readFileSync(from, 'utf8').matchAll(/require\((['"])(\.[^'"]*)\1\)/g)) {
      const want = path.posix.normalize(path.posix.join(path.posix.dirname(rel), m[2]));
      if (want.startsWith('..')) continue;
      const hit = [want, `${want}.js`, `${want}.cjs`, `${want}.json`, `${want}/index.js`].find((r) => [work, top].some((d) => { try { return fs.statSync(path.join(d, r)).isFile(); } catch (e) { return false; } }));
      if (hit) todo.push(hit);
    }
  }
  return [...out];
}

// Which of a code project's files go into its project file: (rel) => bool; null keeps everything.
function scopeOf(folder) {
  if (!isCodeProject(folder)) return null;
  let raw = {};
  try { raw = require('./config').requireConfig(path.join(folder, 'rigkit.config.js')); } catch (e) { /* the settings say why when they're used */ }
  const files = new Set([...required(folder)].filter((r) => !APP.test(r)));
  files.add('rigkit.project.json');
  const dirs = new Set(['characters', 'scenarios']);
  const dirOf = (rel) => { const d = path.posix.dirname(String(rel).replace(/^\.\//, '')); if (d && d !== '.' && !d.startsWith('..')) dirs.add(d); };
  for (const c of raw.characters || []) if (c && c.rig) dirOf(c.rig);
  const b = raw.behavior && !Array.isArray(raw.behavior) ? raw.behavior : {};
  for (const f of [].concat(b.files || [])) files.add(String(f).replace(/^\.\//, ''));
  return (rel) => files.has(rel) || [...dirs].some((d) => rel === d || rel.startsWith(d + '/'));
}

// Every place a build writes, relative to the project folder: [{dir}|{file}].
function outputsOf(folder) {
  let raw = {};
  try { raw = require('./config').requireConfig(path.join(folder, 'rigkit.config.js')); } catch (e) { /* the default output only */ }
  const rel = (p) => { if (!p || typeof p !== 'string' || path.isAbsolute(p)) return null; const r = path.posix.normalize(p.split(path.sep).join('/')); return r.startsWith('..') || r === '.' ? null : r; };
  const out = [{ dir: rel(raw.out) || 'rigkit-build' }];
  const file = (p) => { const r = rel(p); if (r) out.push({ file: r }); };
  file(raw.runtime);
  for (const c of raw.characters || []) { if (c) { file(c.art); file(c.riv); } }
  if (raw.behavior && raw.behavior.out) file(raw.behavior.out);
  return out;
}

module.exports = { isCodeProject, scopeOf, outputsOf, borrowed };
