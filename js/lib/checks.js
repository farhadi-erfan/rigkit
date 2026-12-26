// The checks beyond the art stamps (stamp.js), shared by `rigkit check` and
// the studio's Build tab: part renames, behavior files, and the behavior
// outputs the app loads. Rows as stamp.check's: {name, riv (the file), problem,
// note, ok?, character?}; problem null means it's fine.
'use strict';
const fs = require('fs');
const path = require('path');
const KIT = path.join(__dirname, '..', '..');

function extraRows(cfg) {
  const rows = [];
  // Part renames (edits/names.json): each names a part draw.py still makes, uniquely.
  const N = require('./names');
  for (const ch of cfg.characters) {
    if (!fs.existsSync(ch.rig)) continue;
    const f = require('./partdoc').fileOf(path.dirname(ch.rig));
    const probs = N.check(ch);
    for (const m of probs) rows.push({ name: `${ch.name} renames`, character: ch.name, riv: f, problem: m });
    if (!probs.length && Object.keys(N.read(path.dirname(ch.rig))).length) rows.push({ name: `${ch.name} renames`, character: ch.name, riv: f, problem: null });
  }
  // Edited shapes whose drawing has changed since (draw.py): a note, not a
  // failure (the edit still wins); revert or keep settles it.
  const PE = require('./partedits');
  for (const ch of cfg.characters) {
    const dir = path.dirname(ch.rig);
    for (const [file, d] of Object.entries(PE.drawing(dir))) if (d.changed) rows.push({ name: `${ch.name} ${file} shapes`, character: ch.name, riv: PE.svgOf(dir, file), problem: null, note: `draw.py draws ${file} differently since its shapes were edited (the edit is kept): rigkit parts ${ch.name} revert ${file} goes back to the drawing, keep ${file} keeps the edit` });
  }
  // Behavior files: valid against the states and the project's actions.
  const BH = require('./behavior');
  const entries = BH.files(cfg);
  for (const r of BH.checkAll(cfg)) {
    const e = entries.find((x) => x.file === r.file);
    const character = e && !e.project ? e.name : null;
    for (const m of r.errors) rows.push({ name: `behavior ${r.name}`, character, riv: r.file, problem: m, behavior: true });
    for (const w of r.warnings) rows.push({ name: `behavior ${r.name}`, character, riv: r.file, problem: null, note: w, behavior: true });
    if (!r.errors.length) rows.push({ name: `behavior ${r.name}`, character, riv: r.file, problem: null, behavior: true });
  }
  // The behavior outputs the app loads.
  const bSpec = BH.spec(cfg);
  if (bSpec.out) {
    const want = BH.moduleText(cfg);
    const have = fs.existsSync(bSpec.out) ? fs.readFileSync(bSpec.out, 'utf8') : null;
    rows.push({ name: 'behaviors', riv: bSpec.out, problem: have === want ? null : have == null ? 'missing (rigkit build writes it)' : 'out of date with the behavior files (rigkit build)' });
  }
  if (cfg.runtime && (entries.some((e) => e.exists) || cfg.behavior)) {
    const bf = path.join(path.dirname(cfg.runtime), 'rigkit-behavior.js');
    const want = fs.readFileSync(path.join(KIT, 'js', 'runtime', 'behavior.js'), 'utf8');
    rows.push({ name: 'behavior runner', riv: bf, problem: fs.existsSync(bf) && fs.readFileSync(bf, 'utf8') === want ? null : 'missing or not this rigkit\'s (rigkit build copies it)' });
  }
  return rows;
}

module.exports = { extraRows };
