// Git and project files. A .barare is binary to git; rigkit gives git:
//
// - a text view (textconv) so `git diff`, `git log -p` and `git show` print the
//   changed documents as readable text and media by name, size and hash;
// - a merge step, document by document: a document only one side changed is
//   taken from that side; JSON both changed is merged field by field (the same
//   rule as saves). A field both changed, or a picture or script both changed,
//   keeps your version and is listed as a clash to choose (`rigkit git clashes`,
//   `rigkit git take <path> mine|theirs`), and git reports the file in conflict
//   until they're all chosen.
//
//   rigkit git setup            once per clone: .gitattributes (committed) + this clone's git config
//   rigkit git textconv <file>  what git calls for diffs
//   rigkit git merge %O %A %B %P   what git calls for merges
//   rigkit git clashes [file]   what a merge left to choose
//   rigkit git take <path> mine|theirs [--project f]
//
// The working copy's bookkeeping (the copies table) is per machine and never
// shown or merged. Each side's history stays; the merge is a new edit "by merge".
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const B = require('./barare');

const KIT = path.join(__dirname, '..', '..');
const kb = (n) => (n < 1024 ? `${n} B` : n < 1024 * 1024 ? `${(n / 1024).toFixed(1)} KB` : `${(n / 1024 / 1024).toFixed(1)} MB`);

// A copy to read from (git's temp files, or another side of a merge): opening adds SQLite's side files, so not in place.
function readCopy(file) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'rigkit-git-'));
  const f = path.join(tmp, 'side.barare');
  fs.copyFileSync(file, f);
  const p = B.open(f);
  return { p, done: () => { p.close(); fs.rmSync(tmp, { recursive: true, force: true }); } };
}
const entriesOf = (p) => new Map(p.list().map((e) => [e.path, e]));
const textOf = (p, e) => p.blob(e.hash).toString('utf8');

// The readable text git diffs. -> string
function textconv(file) {
  if (!fs.existsSync(file) || !fs.statSync(file).size) return ''; // a file added or removed: nothing on that side
  if (!B.isProjectFile(file)) return fs.readFileSync(file, 'utf8');
  const { p, done } = readCopy(file);
  try {
    const out = [`rigkit project file: ${p.meta('name') || ''} (format ${p.meta('format')})`];
    for (const e of p.list()) {
      if (e.kind === 'bin') { out.push('', `== ${e.path}  (${kb(e.size)}, ${e.hash.slice(0, 12)})`); continue; }
      let t = textOf(p, e);
      if (e.kind === 'json') { try { t = JSON.stringify(JSON.parse(t), null, 2); } catch (x) { /* as it is */ } }
      out.push('', `== ${e.path}`, t.replace(/\n$/, ''));
    }
    return out.join('\n') + '\n';
  } finally { done(); }
}

// Git's merge: base, ours (written in place: the result), theirs. -> {merged, taken, clashes}
function merge(baseFile, oursFile, theirsFile, { label } = {}) {
  const O = fs.existsSync(baseFile) && fs.statSync(baseFile).size ? readCopy(baseFile) : null;
  const T = readCopy(theirsFile);
  const A = B.open(oursFile);
  const out = { merged: [], taken: [], clashes: [] };
  try {
    const o = O ? entriesOf(O.p) : new Map(), a = entriesOf(A), t = entriesOf(T.p);
    const theirBuf = (e) => T.p.blob(e.hash);
    A.tx(() => {
      const clashes = []; // a new merge's list replaces an old one
      for (const pth of new Set([...o.keys(), ...a.keys(), ...t.keys()])) {
        const eo = o.get(pth), ea = a.get(pth), et = t.get(pth);
        const h = (e) => (e ? e.hash : null);
        if (h(ea) === h(et)) continue; // the same both sides
        if (h(eo) === h(ea)) { // only theirs changed
          if (et) A.put(pth, theirBuf(et), { by: 'merge' }); else A.del(pth, { by: 'merge' });
          out.taken.push(pth);
          continue;
        }
        if (h(eo) === h(et)) continue; // only ours changed
        // Both changed.
        if (ea && et && B.isJson(pth)) {
          const fields = [];
          let base = {};
          try { base = eo ? JSON.parse(O.p.blob(eo.hash).toString('utf8')) : {}; } catch (x) { base = {}; }
          const res = B.merge3(base, JSON.parse(textOf(A, ea)), JSON.parse(textOf(T.p, et)), '', fields);
          A.put(pth, JSON.stringify(res, null, 2) + '\n', { by: 'merge' });
          if (fields.length) clashes.push({ path: pth, fields, theirs: A.keep(theirBuf(et), { json: true }) });
          out.merged.push(pth);
          if (fields.length) out.clashes.push({ path: pth, fields });
          continue;
        }
        // A picture, a script, or one side removed it: keep yours, list it.
        clashes.push({ path: pth, fields: [], theirs: et ? A.keep(theirBuf(et), { json: B.isJson(pth) }) : null, removed: !et ? 'theirs' : !ea ? 'mine' : null });
        out.clashes.push({ path: pth, fields: [], removed: !et ? 'theirs' : !ea ? 'mine' : null });
      }
      A.meta('git.clashes', clashes);
      if (label) A.meta('git.merged', { label, at: Date.now() });
    });
  } finally { A.close(); T.done(); if (O) O.done(); }
  return out;
}

// What a merge left to choose. -> [{path, fields, removed}]
function clashes(file) {
  const p = B.open(file);
  try { return (p.meta('git.clashes') || []).map(({ path: pth, fields, removed }) => ({ path: pth, fields, removed })); } finally { p.close(); }
}
// Chooses one: mine (as merged, keeping yours where they clashed) or theirs (their whole document).
function take(file, pth, which) {
  if (!['mine', 'theirs'].includes(which)) throw new Error('take <path> mine|theirs');
  const p = B.open(file);
  try {
    return p.tx(() => {
      const list = p.meta('git.clashes') || [];
      const c = list.find((x) => x.path === pth);
      if (!c) throw new Error(`${pth} has nothing to choose${list.length ? ` (left: ${list.map((x) => x.path).join(', ')})` : ''}`);
      if (which === 'theirs') { if (c.theirs) p.put(pth, p.blob(c.theirs), { by: 'merge' }); else p.del(pth, { by: 'merge' }); }
      const left = list.filter((x) => x !== c);
      p.meta('git.clashes', left);
      return { left: left.length };
    });
  } finally { p.close(); }
}

// Once per clone: the attributes (committed, so others' clones know the files) and this clone's drivers.
function setup(dir = process.cwd()) {
  const git = (...a) => spawnSync('git', a, { cwd: dir, encoding: 'utf8' });
  const top = git('rev-parse', '--show-toplevel');
  if (top.status !== 0) throw new Error('this folder isn\u2019t in a git repository');
  const root = top.stdout.trim();
  const attrs = path.join(root, '.gitattributes'), line = '*.barare diff=barare merge=barare';
  const had = fs.existsSync(attrs) ? fs.readFileSync(attrs, 'utf8') : '';
  if (!had.split('\n').some((l) => l.trim() === line)) fs.writeFileSync(attrs, had + (had && !had.endsWith('\n') ? '\n' : '') + line + '\n');
  const run = `"${process.execPath}" "${path.join(KIT, 'bin', 'rigkit.js')}" git`;
  git('config', 'diff.barare.textconv', `${run} textconv`);
  git('config', 'diff.barare.binary', 'true');
  git('config', 'merge.barare.name', 'rigkit project file merge');
  git('config', 'merge.barare.driver', `${run} merge %O %A %B %P`);
  return { root, attributes: path.relative(dir, attrs) || '.gitattributes', added: !had.includes(line) };
}

const USAGE = `rigkit git setup                 readable diffs and merges for project files in this clone
rigkit git clashes [file]        what a merge left to choose
rigkit git take <path> mine|theirs [file]   choose one`;

// For the CLI. Exit codes matter to git: merge exits 1 when clashes are left.
function cmd(argv, { file: projectFile } = {}) {
  const [what, ...rest] = argv;
  if (what === 'textconv') { process.stdout.write(textconv(rest[0])); return 0; }
  if (what === 'merge') {
    const [base, ours, theirs, label] = rest;
    const r = merge(base, ours, theirs, { label });
    const name = label || path.basename(ours);
    if (r.clashes.length) {
      console.error(`rigkit: ${name}: merged ${r.merged.length + r.taken.length} document${r.merged.length + r.taken.length === 1 ? '' : 's'}; ${r.clashes.length} need${r.clashes.length === 1 ? 's' : ''} you to choose (your version is in for now):`);
      for (const c of r.clashes) console.error(`  ${c.path}${c.fields.length ? `: ${c.fields.slice(0, 6).join(', ')}` : c.removed === 'theirs' ? ': they removed it, you changed it' : c.removed === 'mine' ? ': you removed it, they changed it' : ': both changed it'}`);
      console.error(`rigkit: choose with rigkit git take <path> mine|theirs, then git add ${name}`);
      return 1;
    }
    console.error(`rigkit: ${name}: merged (${r.taken.length} taken from theirs, ${r.merged.length} merged field by field)`);
    return 0;
  }
  if (what === 'setup') { const r = setup(); console.log(`readable diffs and merges for project files are on in this clone${r.added ? `; ${r.attributes} names them (commit it)` : ''}`); return 0; }
  const file = (what === 'clashes' ? rest[0] : rest[2]) || projectFile;
  if (!file) throw new Error('name the project file');
  if (what === 'clashes') {
    const l = clashes(file);
    console.log(l.length ? l.map((c) => `${c.path}${c.fields.length ? `: ${c.fields.join(', ')}` : c.removed ? `: removed by ${c.removed === 'mine' ? 'you' : 'them'}` : ''}`).join('\n') + `\nchoose with rigkit git take <path> mine|theirs` : 'nothing to choose');
    return 0;
  }
  if (what === 'take') {
    const r = take(file, rest[0], rest[1]);
    console.log(r.left ? `${r.left} left to choose (rigkit git clashes)` : `all chosen: git add ${path.relative(process.cwd(), file)} and finish the merge`);
    return 0;
  }
  console.log(USAGE);
  return what ? 1 : 0;
}

module.exports = { textconv, merge, clashes, take, setup, cmd, USAGE };
