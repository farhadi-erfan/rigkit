// Appearance edits: colours and outline widths, from the studio's Appearance
// panel or `rigkit parts <char> paint | palette`, merged into the rig by the
// build (after the parts edits and renames), so the SVG and the Rive file both
// get them. draw.py stays the source of the shapes.
//
//   <character folder>/edits/paint.json
//   {
//     "palette": { "#7c7993": "#c9813f" },          one colour for another, everywhere
//     "paths": {                                   one path's paint (wins over the palette)
//       "sTorso": { "3": { "fill": "#c9813f", "stroke": "none", "width": 2.5,
//                          "was": { "fill": "#7c7993", "stroke": "#3b2a20", "width": 2 } } }
//     }
//     "slots": {                                   colours a game can change per copy (NPC variants)
//       "hair": { "colors": ["#4a3020", "#2f1d12"],          the drawn colours it covers
//                 "options": { "brown": ["#4a3020", "#2f1d12"], "red": ["#b8432f", "#7a2a1d"] } }
//     }
//   }
//
// Slots don't change the drawing: the build adds a CSS custom property per
// colour (--rk-c-<slot>-<i>), and the runtime's setColors({hair: 'red'}) or
// randomColors() picks an option for one copy on screen.
//
// Paths are numbered per part run as `rigkit parts <char> paths <part>` lists
// them (a part whose art is split by its children has runs <part>, <part>-2, ...).
// width is in rig units (the Properties panel's); "none" removes a fill or an
// outline. was: the path's paint as drawn when it was edited. If draw.py has
// changed that path since (or the numbering moved), the edit is reported and
// skipped rather than painting another path.
'use strict';

const HEX = /^#[0-9a-f]{6}$/;
// '#ABC' / '#aabbcc' / 'none' -> '#aabbcc' | 'none'; anything else throws.
function color(c) {
  const s = String(c).trim().toLowerCase();
  if (s === 'none') return 'none';
  const m = s.match(/^#?([0-9a-f]{3}|[0-9a-f]{6})$/);
  if (!m) throw new Error(`"${c}": a colour like #c9813f (or none)`);
  const h = m[1].length === 3 ? m[1].replace(/./g, (x) => x + x) : m[1];
  return '#' + h;
}
// For comparing: null for no paint, '#rrggbb' when it is hex, else as given.
const norm = (c) => { if (c == null || c === 'none') return null; try { return color(c); } catch (e) { return String(c).toLowerCase(); } };
const same = (a, b) => norm(a) === norm(b);
const sameWidth = (a, b) => Math.abs((+a || 0) - (+b || 0)) < 1e-3;

function validate(data) {
  if (!data || typeof data !== 'object' || Array.isArray(data)) throw new Error('paint.json: an object');
  const out = {};
  if (data.palette) {
    out.palette = {};
    for (const [from, to] of Object.entries(data.palette)) {
      const f = color(from);
      if (f === 'none') throw new Error('palette: a colour to replace, not none');
      out.palette[f] = color(to);
    }
  }
  if (data.paths) {
    out.paths = {};
    for (const [file, byI] of Object.entries(data.paths)) {
      for (const [i, e] of Object.entries(byI || {})) {
        if (!/^\d+$/.test(i)) throw new Error(`paths.${file}: path numbers, not "${i}"`);
        const one = {};
        if (e.fill !== undefined) one.fill = color(e.fill);
        if (e.stroke !== undefined) one.stroke = color(e.stroke);
        if (e.width !== undefined) { if (!(+e.width >= 0 && +e.width <= 200)) throw new Error(`paths.${file}.${i}: width 0 to 200`); one.width = +(+e.width).toFixed(3); }
        if (!Object.keys(one).length) continue;
        if (e.was) one.was = { fill: norm(e.was.fill), stroke: norm(e.was.stroke), width: +e.was.width || 0 };
        (out.paths[file] = out.paths[file] || {})[i] = one;
      }
    }
  }
  if (data.slots) {
    out.slots = {};
    for (const [name, sl] of Object.entries(data.slots)) {
      if (!/^[a-z][\w-]{0,30}$/i.test(name)) throw new Error(`slots: "${name}": a short name (letters, digits, - and _)`);
      const colors = (sl && sl.colors || []).map(color);
      if (!colors.length || colors.includes('none')) throw new Error(`slots.${name}: list the drawn colours it covers (colors)`);
      const options = {};
      for (const [o, v] of Object.entries((sl && sl.options) || {})) {
        if (!/^[\w-]{1,30}$/.test(o)) throw new Error(`slots.${name}.options: "${o}": a short name`);
        const list = (Array.isArray(v) ? v : [v]).map(color);
        if (list.length > colors.length) throw new Error(`slots.${name}.options.${o}: at most ${colors.length} colours (one per colour the slot covers)`);
        options[o] = list;
      }
      out.slots[name] = { colors, options };
    }
  }
  return out;
}
// A character's colour slots (edits/paint.json), {} when none.
function slotsOf(ch) {
  try {
    const f = require('path').join(require('path').dirname(ch.rig), 'edits', 'paint.json');
    return validate(JSON.parse(require('fs').readFileSync(f, 'utf8'))).slots || {};
  } catch (e) { return {}; }
}
// CSS for the slots: each covered colour, wherever it's a fill or an outline,
// takes its slot's property (falling back to itself).
function slotCss(prefix, slots) {
  const out = [];
  for (const [name, sl] of Object.entries(slots)) sl.colors.forEach((c, i) => {
    const v = `var(--rk-c-${name}-${i}, ${c})`;
    out.push(`.${prefix} [fill="${c}" i]{fill:${v}}`, `.${prefix} [stroke="${c}" i]{stroke:${v}}`);
  });
  return out.join('\n');
}
const none = (p) => !p || ((!p.palette || !Object.keys(p.palette).length) && (!p.paths || !Object.keys(p.paths).length));

// A rig's paintable paths: {runFile: [{i, fill, stroke, width, alpha, part, look?}]}
// (look: a shape variant's option, partedits.js; part is then the part it varies).
// For naming a path (the shape editor's guess): its pieces, its box's area, its name.
function shapeInfo(s) {
  const xs = [], ys = [];
  for (const p of s.paths || []) for (const q of [p.start, ...p.segs.map((g) => g.p)]) if (q) { xs.push(q[0]); ys.push(q[1]); }
  const area = xs.length ? +((Math.max(...xs) - Math.min(...xs)) * (Math.max(...ys) - Math.min(...ys))).toFixed(2) : 0;
  return { subs: (s.paths || []).length, area, ...(s.name ? { name: s.name } : {}) };
}
function list(rig) {
  const out = {};
  for (const [file, run] of require('./partedits').runsOf(rig)) {
    out[file] = run.node.children.slice(run.from, run.to).filter((s) => !s.maskName).map((s, i) => ({ i, part: run.node.variant && run.parent ? run.parent.name : run.node.name, ...(run.node.variant && run.node.variant.option !== 'drawn' ? { look: run.node.variant.option } : {}), fill: norm(s.paint && s.paint.fill), stroke: norm(s.paint && s.paint.stroke), width: (s.paint && s.paint.width) || 0, ...(s.paint && s.paint.alpha != null ? { alpha: s.paint.alpha } : {}), ...shapeInfo(s) }));
  }
  return out;
}

// The rig with the paint edits applied (a copy). warn(message) for skipped ones.
function apply(rig, paint, warn = () => {}) {
  if (none(paint)) return rig;
  const out = JSON.parse(JSON.stringify(rig));
  const runs = require('./partedits').runsOf(out);
  // The path edits, checked against the paint as drawn (before the palette).
  const targets = [];
  for (const [file, byI] of Object.entries(paint.paths || {})) {
    const run = runs.get(file);
    if (!run) { warn(`edits/paint.json: "${file}" isn't a part of this rig any more; its paint is skipped`); continue; }
    const shapes = run.node.children.slice(run.from, run.to).filter((s) => !s.maskName);
    for (const [i, e] of Object.entries(byI)) {
      const s = shapes[+i];
      if (!s) { warn(`edits/paint.json: ${file} has no path ${i} now (it has ${shapes.length}); skipped`); continue; }
      const p = s.paint || {};
      if (e.was && !(same(e.was.fill, p.fill) && same(e.was.stroke, p.stroke) && sameWidth(e.was.width, p.stroke ? p.width : 0))) {
        warn(`edits/paint.json: ${file} path ${i} was drawn differently when it was painted (draw.py changed?); skipped. rigkit parts <char> paint ${file} ${i} --clear drops it`);
        continue;
      }
      targets.push([s, e]);
    }
  }
  // The palette, on every painted shape.
  const pal = paint.palette || {};
  if (Object.keys(pal).length) {
    const walk = (n) => {
      if (n.kind !== 'part') { if (!n.maskName && n.paint) for (const k of ['fill', 'stroke']) { const c = norm(n.paint[k]); if (c && pal[c]) n.paint[k] = pal[c] === 'none' ? null : pal[c]; } return; }
      n.children.forEach(walk);
    };
    Object.values(out.views).forEach(walk);
  }
  for (const [s, e] of targets) {
    s.paint = { ...(s.paint || {}) };
    if (e.fill) s.paint.fill = e.fill === 'none' ? null : e.fill;
    if (e.stroke) s.paint.stroke = e.stroke === 'none' ? null : e.stroke;
    if (e.width !== undefined) s.paint.width = e.width;
    if (s.paint.stroke && !s.paint.width) s.paint.width = 1; // a new outline needs a width
    if (!s.paint.stroke) s.paint.width = 0;
  }
  return out;
}

module.exports = { slotsOf, slotCss,  color, validate, apply, list, none };
