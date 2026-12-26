// A character's parts document (docs/design/keys-and-labels.md, stage 3): one
// file, <character folder>/edits/parts.json, holding everything about its parts
// by key:
//   parts    hand edits per part (partedits.js): shapes, splits, variants, adds
//   order    the drawing order, if changed
//   names    drawn name -> key, for parts the drawing code calls something else (names.js)
//   labels   the names people see (labels.js; other kinds' labels under "_")
//   pivots   joint overrides, in rig units
//   paint    palette swaps and per-path colours (paint.js)
// Projects from before kept the last four as names.json, labels.json,
// pivots.json and paint.json beside it: they're read as they are, and folded
// into this document the first time any of it is saved.
'use strict';
const fs = require('fs');
const path = require('path');

const SECTIONS = ['names', 'labels', 'pivots', 'paint'];
const fileOf = (charDir) => path.join(charDir, 'edits', 'parts.json');
const legacyOf = (charDir, sec) => path.join(charDir, 'edits', `${sec}.json`);
const has = (o) => !!o && typeof o === 'object' && Object.keys(o).length > 0;

function parse(f) {
  try { return JSON.parse(fs.readFileSync(f, 'utf8')); }
  catch (e) { throw new Error(`${path.relative(process.cwd(), f)} is not valid JSON: ${e.message}`); }
}
// The document as saved (no legacy files folded in).
function raw(charDir) {
  const f = fileOf(charDir);
  return fs.existsSync(f) ? parse(f) : {};
}
// One section: from the document, else the old file it came from.
function get(charDir, sec) {
  const doc = raw(charDir);
  if (doc[sec] && typeof doc[sec] === 'object') return doc[sec];
  const old = legacyOf(charDir, sec);
  return fs.existsSync(old) ? parse(old) : {};
}
// Saves a whole document: the old files are folded in (and removed) first.
function save(charDir, doc) {
  for (const s of SECTIONS) {
    const old = legacyOf(charDir, s);
    if (!fs.existsSync(old)) continue;
    if (!(s in doc)) doc[s] = parse(old);
    fs.rmSync(old, { force: true });
  }
  for (const s of SECTIONS) if (!has(doc[s])) delete doc[s];
  const f = fileOf(charDir);
  const keep = has(doc.parts) || doc.order || has(doc.drawRules) || has(doc.parents) || SECTIONS.some((s) => has(doc[s]));
  if (!keep) { fs.rmSync(f, { force: true }); return null; }
  const out = { 'rigkit-parts': 1, parts: doc.parts || {} };
  for (const [k, v] of Object.entries(doc)) if (k !== 'rigkit-parts' && k !== 'parts') out[k] = v;
  fs.mkdirSync(path.dirname(f), { recursive: true });
  fs.writeFileSync(f, JSON.stringify(out, null, 2) + '\n');
  return f;
}
// Replaces one section, keeping the rest of the document as saved.
function put(charDir, sec, data) {
  if (!SECTIONS.includes(sec)) throw new Error(`the parts document's sections are ${SECTIONS.join(', ')}`);
  const doc = raw(charDir);
  doc[sec] = data || {};
  return save(charDir, doc);
}
// Folds the old files in without changing anything else (rigkit migrate, tests).
function fold(charDir) {
  if (!SECTIONS.some((s) => fs.existsSync(legacyOf(charDir, s)))) return false;
  save(charDir, raw(charDir));
  return true;
}

module.exports = { SECTIONS, fileOf, legacyOf, raw, get, put, save, fold };
