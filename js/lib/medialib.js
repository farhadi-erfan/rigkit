// The project's pictures and sounds for scenarios, kept once and used by any
// of them: scenarios/_library/<file>. A scenario refers to one as
// "../_library/<file>" (its files are named from its own folder, so the player,
// the page and video exports and placed scenarios find it with no more ado).
// Replacing a file changes it in every scenario; one in use can't be removed.
// (A scenario's name starts with a letter, so none is called _library.)
'use strict';
const fs = require('fs');
const path = require('path');

const DIR = '_library', PRE = `../${DIR}/`;
const TYPES = { picture: /\.(png|jpe?g|webp|svg|gif)$/i, sound: /\.(mp3|wav|ogg|m4a)$/i };
const kindOf = (f) => Object.keys(TYPES).find((k) => TYPES[k].test(f)) || null;
const SC = () => require('./scenario');
const dirOf = (cfgFile) => path.join(SC().dirOf(cfgFile), DIR);
const refOf = (file) => PRE + file;
const fileIn = (ref) => (String(ref || '').startsWith(PRE) ? String(ref).slice(PRE.length) : null);
const record = (cfgFile, what) => { try { require('./actions').record(path.dirname(cfgFile), { type: 'scenario', scenario: what }); } catch (e) { /* the log is optional */ } };

// Every file a scenario refers to, with a way to change it: [{ref, set}].
function refs(s) {
  return [...(s.backdrop ? [{ ref: s.backdrop, set: (v) => { s.backdrop = v; } }] : []),
    ...(s.overlays || []).filter((o) => o.file).map((o) => ({ ref: o.file, set: (v) => { o.file = v; } })),
    ...(s.audio || []).filter((a) => a.file).map((a) => ({ ref: a.file, set: (v) => { a.file = v; } }))];
}
const all = (cfgFile) => SC().list(cfgFile).filter((x) => !x.error).map((x) => SC().read(cfgFile, x.name));
const filesIn = (d) => (fs.existsSync(d) ? fs.readdirSync(d).filter((f) => kindOf(f) && fs.statSync(path.join(d, f)).isFile()).sort() : []);

// What there is: the shared ones, and those that are in one scenario's folder only.
// -> {shared: [{file, ref, kind, size, used: [scenarios]}], own: [{scenario, file, kind, size}]}
function list(cfgFile) {
  const d = dirOf(cfgFile), scs = all(cfgFile);
  const size = (f) => fs.statSync(f).size;
  return {
    shared: filesIn(d).map((file) => ({ file, ref: refOf(file), kind: kindOf(file), size: size(path.join(d, file)), used: scs.filter((s) => refs(s).some((r) => r.ref === refOf(file))).map((s) => s.name) })),
    own: scs.flatMap((s) => { const a = SC().assetsOf(cfgFile, s.name); return filesIn(a).map((file) => ({ scenario: s.name, file, kind: kindOf(file), size: size(path.join(a, file)) })); }),
  };
}

const clean = (name) => { const f = path.basename(String(name || '')); if (!/^[\w .()-]+$/.test(f) || f.startsWith('.') || !kindOf(f)) throw new Error('a picture (png, jpg, webp, svg, gif) or a sound (mp3, wav, ogg, m4a), named with letters, digits, spaces and . ( ) -'); return f; };

// Puts one in. The same file again is the one already there; another file of
// the same name gets the next free name. -> its file name in the library
function put(cfgFile, name, data) {
  const f = clean(name), d = dirOf(cfgFile), ext = path.extname(f), base = f.slice(0, -ext.length);
  let to = f, i = 2;
  while (fs.existsSync(path.join(d, to))) {
    if (fs.readFileSync(path.join(d, to)).equals(data)) return to;
    to = `${base}-${i++}${ext}`;
  }
  fs.mkdirSync(d, { recursive: true });
  fs.writeFileSync(path.join(d, to), data);
  record(cfgFile, null);
  return to;
}

const must = (cfgFile, file) => { const f = path.basename(String(fileIn(file) || file || '')); if (!f || !fs.existsSync(path.join(dirOf(cfgFile), f))) throw new Error(`the library has no ${f || 'such file'} (${filesIn(dirOf(cfgFile)).join(', ') || 'it is empty'})`); return f; };
const trash = (cfgFile, file) => { const t = path.join(path.dirname(cfgFile), '.rigkit', 'trash', `library-${Date.now()}`); fs.mkdirSync(t, { recursive: true }); fs.copyFileSync(path.join(dirOf(cfgFile), file), path.join(t, file)); };

// A new version of one, under its name: every scenario using it shows it (the old one goes to the trash).
function replace(cfgFile, file, data, from) {
  const f = must(cfgFile, file);
  if (path.extname(String(from || f)).toLowerCase() !== path.extname(f).toLowerCase()) {
    // Another type of file can't keep the name: a new one, and the scenarios follow.
    if (kindOf(from) !== kindOf(f)) throw new Error(`${f} is a ${kindOf(f)}: replace it with a ${kindOf(f)}`);
    const to = put(cfgFile, f.slice(0, -path.extname(f).length) + path.extname(from).toLowerCase(), data);
    const used = point(cfgFile, refOf(f), refOf(to));
    trash(cfgFile, f); fs.rmSync(path.join(dirOf(cfgFile), f));
    return { file: to, used };
  }
  trash(cfgFile, f);
  fs.writeFileSync(path.join(dirOf(cfgFile), f), data);
  record(cfgFile, null);
  return { file: f, used: list(cfgFile).shared.find((x) => x.file === f).used };
}
// The scenarios that refer to one file refer to another.
function point(cfgFile, from, to) {
  const done = [];
  for (const s of all(cfgFile)) { const r = refs(s).filter((x) => x.ref === from); if (!r.length) continue; r.forEach((x) => x.set(to)); SC().write(cfgFile, s); done.push(s.name); }
  return done;
}
function remove(cfgFile, file) {
  const f = must(cfgFile, file), used = list(cfgFile).shared.find((x) => x.file === f).used;
  if (used.length) throw new Error(`${f} is used in ${used.join(', ')}: take it out there first`);
  trash(cfgFile, f); fs.rmSync(path.join(dirOf(cfgFile), f));
  record(cfgFile, null);
  return f;
}
// A file from one scenario's own folder into the library; that scenario uses the shared one from then on.
function share(cfgFile, scenario, file) {
  const s = SC().read(cfgFile, scenario), f = path.basename(String(file || '')), at = path.join(SC().assetsOf(cfgFile, scenario), f);
  if (!f || !fs.existsSync(at)) throw new Error(`${scenario} has no ${f || 'such file'} of its own`);
  const to = put(cfgFile, f, fs.readFileSync(at));
  const r = refs(s).filter((x) => x.ref === f);
  if (r.length) { r.forEach((x) => x.set(refOf(to))); SC().write(cfgFile, s); }
  fs.rmSync(at);
  return to;
}

// What someone typed for a picture or sound: "library:night.png" -> its reference;
// a file in the library's folder too. null: not one of the library's.
function pick(cfgFile, v) {
  const t = String(v || '');
  if (t.startsWith('library:')) return refOf(must(cfgFile, t.slice(8).trim()));
  if (t.startsWith(PRE)) return refOf(must(cfgFile, t));
  const p = path.resolve(t);
  return path.dirname(p) === dirOf(cfgFile) && fs.existsSync(p) ? refOf(path.basename(p)) : null;
}
// How to show one to a person.
const say = (ref) => (fileIn(ref) ? `${fileIn(ref)} (library)` : ref);

module.exports = { DIR, PRE, dirOf, refOf, fileIn, kindOf, refs, list, put, replace, remove, share, pick, say };
