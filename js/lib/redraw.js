// Parts linked to the drawing code (docs/design/keys-and-labels.md, stage 2).
//
// A character's parts come from its drawing code (draw.py --parts). Parts
// edited by hand keep their own shapes and win over the drawing (partedits.js:
// shapes, with a fingerprint of what the code drew then); Revert to drawing
// links one back. Here:
//
// - redraw: runs the drawing code again when it changed (saving it in the
//   studio, an agent editing it, rigkit build), stamped with a hash of the
//   code it drew (parts/.drawn), so a git checkout doesn't fool it.
// - renamed parts: when the code calls a part something else ("lid" becomes
//   "top"), the old part vanishes and a new one appears in about the same
//   place. If anything used the old one (animation, pivots, labels, edited
//   shapes...), rigkit suggests it's the same part; relink() keeps its key, so
//   nothing that refers to it changes: the code's new name maps to the old key
//   (edits/names.json), and its hand edits move to the new name.
'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const dirOf = (ch) => path.dirname(ch.rig);
const drawOf = (ch) => path.join(dirOf(ch), 'draw.py');
const stampOf = (ch) => path.join(dirOf(ch), 'parts', '.drawn');
const sha = (t) => crypto.createHash('sha1').update(t).digest('hex').slice(0, 16);
// The code's hash without where rigkit is (its sys.path line): that path differs
// in a project file's working copy, or on another computer, and draws the same.
const hash = (f) => sha(fs.readFileSync(f, 'utf8').replace(/^(\s*sys\.path\.insert\(\d+,\s*).*$/gm, '$1rigkit)'));
const rawHash = (f) => sha(fs.readFileSync(f)); // stamps from before that

// Whether the drawing code changed since its parts were drawn. A character
// without a stamp yet (drawn before this) counts as drawn from what it has now;
// one without drawn parts (a fresh clone builds from its rig) isn't redrawn.
function stale(ch) {
  const draw = drawOf(ch);
  if (!fs.existsSync(draw) || !fs.existsSync(path.join(dirOf(ch), 'parts', 'layout.json'))) return false;
  let was = null; try { was = fs.readFileSync(stampOf(ch), 'utf8').trim(); } catch (e) { stamp(ch); return false; }
  if (was === hash(draw)) return false;
  if (was === rawHash(draw)) { stamp(ch); return false; }
  return true;
}
function stamp(ch) {
  const f = stampOf(ch);
  if (!fs.existsSync(path.dirname(f))) return;
  fs.writeFileSync(f, hash(drawOf(ch)) + '\n');
}

// Each drawn part file per view, with its box (the SVG's viewBox): {"view|file": [x, y, w, h]}.
function snapshot(ch) {
  const d = dirOf(ch), out = {};
  let layout = [];
  try { layout = JSON.parse(fs.readFileSync(path.join(d, 'parts', 'layout.json'), 'utf8')); } catch (e) { return out; }
  for (const row of layout) {
    const id = row[0], file = String(id).split('|').pop();
    if (!/^[\w-]+$/.test(file)) continue;
    let box = null;
    try { const m = fs.readFileSync(path.join(d, 'parts', `${file}.svg`), 'utf8').match(/viewBox="([-\d.\s]+)"/); if (m) box = m[1].trim().split(/\s+/).map(Number); } catch (e) { /* no art */ }
    out[id] = box;
  }
  return out;
}
// "view|file" (several views) or "file" (one): -> [view, file]
const split = (id) => { const i = String(id).lastIndexOf('|'); return i < 0 ? ['', String(id)] : [id.slice(0, i), id.slice(i + 1)]; };
const overlap = (a, b) => {
  if (!a || !b) return 0;
  const x = Math.max(0, Math.min(a[0] + a[2], b[0] + b[2]) - Math.max(a[0], b[0])), y = Math.max(0, Math.min(a[1] + a[3], b[1] + b[3]) - Math.max(a[1], b[1]));
  const i = x * y, u = a[2] * a[3] + b[2] * b[3] - i;
  return u > 0 ? i / u : 0;
};

// What uses a part (by its drawn name): the edits that would be lost if it vanished.
function usesOf(ch, file, cfg = null) {
  const E = require('./edits'), PE = require('./partedits'), N = require('./names');
  const d = dirOf(ch), map = N.read(d), name = map[file] || file, uses = [];
  const has = (o) => o && Object.prototype.hasOwnProperty.call(o, name);
  let code = {};
  if (cfg) { try { const st = require('./config').setupFor(cfg, ch, { edits: false }); code = typeof st.poses === 'function' ? st.poses(ch.options || {}) : st.poses || {}; } catch (e) { /* not drawn */ } }
  if ([...Object.values(E.read(ch, 'poses')), ...Object.values(code)].some((e) => e && has(e.parts))) uses.push('animation');
  if (has(E.read(ch, 'pivots'))) uses.push('pivot');
  const lab = E.read(ch, 'labels'); if (has(lab)) uses.push('name');
  const pe = PE.read(d);
  if (Object.entries(pe.parts).some(([k, e]) => k === file || k.startsWith(`${file}-`) || e.split === file || e.variant === file || e.keyOf === file || (e.add && e.add.parent === name))) uses.push('edited shapes');
  const ex = E.read(ch, 'expressions'); if (Object.values(ex).some((g) => Object.values((g && g.options) || {}).some((ps) => ps.includes(name)))) uses.push('expression');
  return uses;
}

// Parts that vanished while others appeared in about the same place: [{from, to, view, uses}].
function renamed(ch, before, after, cfg = null) {
  const gone = Object.keys(before).filter((k) => !(k in after)), added = Object.keys(after).filter((k) => !(k in before));
  const out = [], taken = new Set();
  for (const g of gone) {
    const [view, file] = split(g);
    if (/-\d+$/.test(file)) continue; // a later run of a part follows its part
    const uses = usesOf(ch, file, cfg);
    if (!uses.length) continue;
    let best = null, score = 0.3;
    for (const a of added) {
      if (taken.has(a) || split(a)[0] !== view || /-\d+$/.test(split(a)[1])) continue;
      const s = overlap(before[g], after[a]);
      if (s > score) { score = s; best = a; }
    }
    if (best) {
      taken.add(best);
      // The part as people know it: its key, and its label.
      const key = require('./names').read(dirOf(ch))[file] || file;
      let label = key; try { label = require('./labels').all(require('./config').readRig(ch), require('./edits').read(ch, 'labels'))[key].label; } catch (e) { label = require('./edits').read(ch, 'labels')[key] || key; }
      out.push({ from: file, to: split(best)[1], key, label, view: view || null, uses, overlap: +score.toFixed(2) });
    }
  }
  return out;
}

// Runs the drawing code (draw.py --parts). -> {ok, error, renamed}
function redraw(ch, { python = 'python3', timeout = 180000, cfg = null } = {}) {
  const draw = drawOf(ch);
  if (!fs.existsSync(draw)) return { ok: false, error: `${ch.name} has no drawing code` };
  const before = snapshot(ch);
  const r = require('child_process').spawnSync(python, [draw, '--parts'], { cwd: dirOf(ch), encoding: 'utf8', timeout });
  if (r.status !== 0) {
    const err = ((r.stderr || '') + (r.stdout || '')).trim().split('\n').slice(-6).join('\n') || (r.error && r.error.message) || 'it stopped';
    return { ok: false, error: `the drawing code for ${ch.name} failed: ${err}` };
  }
  stamp(ch);
  return { ok: true, renamed: renamed(ch, before, snapshot(ch), cfg) };
}
// The same, without blocking (the studio's server): -> Promise<{ok, error, renamed}>
function redrawAsync(ch, { python = 'python3', timeout = 180000, cfg = null } = {}) {
  return new Promise((done) => {
    const draw = drawOf(ch);
    if (!fs.existsSync(draw)) return done({ ok: false, error: `${ch.name} has no drawing code` });
    const before = snapshot(ch);
    const p = require('child_process').spawn(python, [draw, '--parts'], { cwd: dirOf(ch) });
    let out = '';
    p.stdout.on('data', (b) => { out += b; }); p.stderr.on('data', (b) => { out += b; });
    const t = setTimeout(() => p.kill(), timeout);
    p.on('error', (e) => { clearTimeout(t); done({ ok: false, error: `the drawing code for ${ch.name} didn't start: ${e.message}` }); });
    p.on('close', (code) => {
      clearTimeout(t);
      if (code !== 0) return done({ ok: false, error: `the drawing code for ${ch.name} failed: ${out.trim().split('\n').slice(-6).join('\n') || 'it stopped'}` });
      stamp(ch);
      done({ ok: true, renamed: renamed(ch, before, snapshot(ch), cfg) });
    });
  });
}

// The drawing now calls a part `to` that it called `from`: keep the part's key
// (what everything refers to) and move its hand edits to the new name.
function relink(ch, from, to) {
  const N = require('./names'), PE = require('./partedits');
  const d = dirOf(ch), map = N.read(d);
  if (!N.VALID.test(from) || !N.VALID.test(to)) throw new Error('relink <old name in the drawing> <new name in the drawing>');
  if (from === to) return { from, to, key: map[from] || from, changed: [] };
  if (!fs.existsSync(path.join(d, 'parts', `${to}.svg`))) throw new Error(`the drawing has no part "${to}" (draw it first)`);
  const key = map[from] || from, changed = [];
  // The code's new name maps to the old key, so the part keeps its key.
  delete map[from];
  if (to !== key) map[to] = key; else delete map[to];
  N.write(d, map); changed.push('names');
  // Its hand edits (keyed by the drawing's names) move along: entries, shapes files, runs (-2, -3...).
  const pe = PE.read(d); let touched = false;
  const re = new RegExp(`^${from.replace(/[-]/g, '\\-')}(-\\d+)?$`);
  for (const k of Object.keys(pe.parts)) {
    const m = k.match(re);
    if (m) {
      const nk = to + (m[1] || '');
      pe.parts[nk] = pe.parts[k]; delete pe.parts[k];
      const a = PE.svgOf(d, k), b = PE.svgOf(d, nk);
      if (fs.existsSync(a)) fs.renameSync(a, b);
      touched = true;
    }
  }
  for (const e of Object.values(pe.parts)) for (const f of ['split', 'variant', 'keyOf']) if (e[f] === from) { e[f] = to; touched = true; }
  if (pe.order) { const o = pe.order.map((n) => n.replace(/\|([^|]+)$/, (all, f) => (re.test(f) ? `|${f.replace(from, to)}` : all))); if (JSON.stringify(o) !== JSON.stringify(pe.order)) { pe.order = o; touched = true; } }
  if (touched) { PE.write(d, pe); changed.push('parts.json'); }
  return { from, to, key, changed };
}

module.exports = { stale, stamp, snapshot, renamed, usesOf, redraw, redrawAsync, relink };
