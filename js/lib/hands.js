// Two-sided hands: a back and a palm for each arm of a character, drawn at the
// end of the forearm as added parts (edits/parts.json), so they can be redrawn,
// moved and recoloured like any other, in one expression group per hand
// (handL, handR: back, palm). The side that shows follows the forearm by
// itself (the group's "turn", worked out in states.js): a hand hanging down
// shows its back, a raised one its palm, like a person facing us. An
// animation that picks a side keeps its pick.
'use strict';
const fs = require('fs');
const path = require('path');
const PE = require('./partedits');
const R = require('./reach');

// One hand, pointing down from the wrist at (0, 0), as long as 1, its thumb at
// +x. The line is open at the wrist, so the hand runs into the arm.
const LINE = 'M -0.22 0 C -0.30 0.12 -0.44 0.20 -0.44 0.42 L -0.46 0.78 C -0.46 0.98 -0.20 0.98 -0.19 0.78 L -0.17 0.60 L -0.17 0.86 C -0.16 1.06 0.12 1.06 0.12 0.86 L 0.12 0.60 L 0.14 0.80 C 0.15 0.98 0.42 0.97 0.41 0.76 L 0.40 0.50 C 0.50 0.56 0.60 0.62 0.68 0.68 C 0.80 0.76 0.94 0.62 0.84 0.50 L 0.50 0.16 C 0.40 0.06 0.28 0.05 0.22 0';
const MARKS = {
  back: ['M -0.36 0.48 Q -0.31 0.43 -0.26 0.47', 'M -0.08 0.46 Q -0.03 0.41 0.02 0.45', 'M 0.20 0.45 Q 0.25 0.40 0.30 0.44'], // knuckles
  palm: ['M 0.30 0.14 C 0.10 0.20 0.06 0.36 0.16 0.50', 'M -0.30 0.40 Q -0.10 0.30 0.02 0.42'], // the thumb's pad, the palm's line
};
const NAMES = { handL: 'Left hand', handR: 'Right hand' };
const f1 = (v) => (Math.round(v * 10) / 10).toString();
const place = (d, map) => d.replace(/(-?[\d.]+) (-?[\d.]+)/g, (_, x, y) => map(+x, +y).map(f1).join(' '));

// The arms of each view: [{view, hand: 'L'|'R', fore, arm, kind}] by the parts' names (mocap.js roles).
function armsOf(rig, kindOf) {
  const M = require('./mocap'), out = [];
  for (const [view, root] of Object.entries(rig.views)) {
    const list = [];
    const walk = (n, parent) => { if (n.kind !== 'part') return; list.push({ name: n.name, parent, pivot: n.pivot }); n.children.forEach((c) => walk(c, n.name)); };
    walk(root, null);
    const roles = M.mapParts(list, {}), geo = R.geometry(root);
    for (const s of ['L', 'R']) {
      const find = (r) => Object.keys(roles).find((p) => roles[p].role === r && roles[p].side === s);
      const arm = find('arm'), fore = find('forearm');
      const g = arm && fore ? R.armOf(geo, arm, fore) : null;
      if (g) out.push({ view, hand: s, fore, arm, g, kind: kindOf(view) });
    }
  }
  return out;
}

// Which side shows with the arm down and up, and which way each side's thumb
// points with the arm down (1: screen right). A side view faces right: the
// near hand is seen from its back, the far one from its palm, thumbs forward.
function looks({ kind, hand }) {
  const inward = hand === 'L' ? 1 : -1;
  if (['side', 'downQuarter', 'upQuarter'].includes(kind)) { const near = hand === 'L'; return near ? { down: 'back', up: 'back', thumb: { back: 1, palm: -1 } } : { down: 'palm', up: 'palm', thumb: { palm: 1, back: -1 } }; }
  if (kind === 'back' || kind === 'up') return { down: 'palm', up: 'back', thumb: { palm: inward, back: -inward } };
  return { down: 'back', up: 'palm', thumb: { back: inward, palm: -inward } };
}

// Draw them. size: times the usual (an arm's own proportions). color: the fill,
// else the arm's end's. -> {added: [part names], groups: {handL: ...}}
function add(cfg, ch, { size = 1, color = null } = {}) {
  const C = require('./config'), E = require('./edits'), VK = require('./viewkinds');
  const charDir = path.dirname(ch.rig);
  const rig = C.readRig(ch), setup = C.setupFor(cfg, ch);
  if (!rig.views_meta) throw new Error('this character was drawn by an old rigkit: run its drawing code again first');
  const arms = armsOf(rig, (v) => VK.kindOf(v, setup.viewKinds || {}));
  if (!arms.length) throw new Error(`${ch.name} has no arm with a forearm to put a hand on (parts named like armL and foreL, or sArmN and sForeN)`);
  const pe = PE.read(charDir), ex = E.read(ch, 'expressions'), taken = require('./states').partsOf(rig);
  const added = [], groups = {}, svgs = {};
  for (const a of arms) {
    const { view, hand, fore, g } = a, group = `hand${hand}`, look = looks(a);
    const m = rig.views_meta[view], k = m.scale;
    const stage = (p) => [(p[0] - m.at[0]) / k + m.feet[0], (p[1] - m.at[1]) / k + m.feet[1]];
    const E0 = stage(g.E), H = stage(g.H), b = Math.hypot(H[0] - E0[0], H[1] - E0[1]);
    const dir = [(H[0] - E0[0]) / b, (H[1] - E0[1]) / b]; // down the forearm
    const L = b * 0.78 * size, wrist = [H[0] - dir[0] * L * 0.72, H[1] - dir[1] * L * 0.72];
    const paint = endPaint(rig.views[view], fore, g.H, k, m.stroke_scale || 1);
    const fill = color || paint.fill, w = paint.width;
    for (const side of ['back', 'palm']) {
      const name = `${fore}_${side}`;
      if (taken[name] || pe.parts[name]) throw new Error(`${ch.name} has "${name}" already: its hands are there (rigkit parts ${ch.name} hands remove takes them out)`);
      const t = look.thumb[side];
      const map = (x, y) => [wrist[0] + (dir[1] * x * t + dir[0] * y) * L, wrist[1] + (-dir[0] * x * t + dir[1] * y) * L];
      const d = place(LINE, map);
      const pts = [...d.matchAll(/(-?[\d.]+) (-?[\d.]+)/g)].map((q) => [+q[1], +q[2]]);
      const x0 = Math.min(...pts.map((p) => p[0])) - w, y0 = Math.min(...pts.map((p) => p[1])) - w, x1 = Math.max(...pts.map((p) => p[0])) + w, y1 = Math.max(...pts.map((p) => p[1])) + w;
      const box = [x0, y0, x1 - x0, y1 - y0].map((v) => +v.toFixed(1));
      const line = (q, n) => `<path d="${q}" fill="none" stroke="${paint.ink}" stroke-width="${+n.toFixed(2)}" stroke-linecap="round" stroke-linejoin="round"/>`;
      svgs[name] = `<svg xmlns="http://www.w3.org/2000/svg" width="${box[2]}" height="${box[3]}" viewBox="${box.join(' ')}"><path d="${d} Z" fill="${fill}"/>${line(d, w)}${MARKS[side].map((q) => line(place(q, map), w * 0.6)).join('')}</svg>`;
      pe.parts[name] = { add: { parent: fore, pivot: wrist.map((v) => +v.toFixed(1)), ...(side === 'back' ? {} : { opacity: 0 }) }, group, option: side, view, base: box, shapes: true };
      added.push(name);
      const G = (groups[group] = groups[group] || { default: 'back', options: { back: [], palm: [] }, turn: [] });
      G.options[side].push(name);
    }
    groups[group].turn.push({ part: fore, tip: `${fore}_back`, down: look.down, up: look.up });
  }
  for (const g of Object.keys(groups)) if (ex[g] || (setup.switches || {})[g]) throw new Error(`${ch.name} has an expression called ${g} already`);
  for (const [n, svg] of Object.entries(svgs)) { fs.mkdirSync(path.dirname(PE.svgOf(charDir, n)), { recursive: true }); fs.writeFileSync(PE.svgOf(charDir, n), svg); }
  PE.write(charDir, pe);
  E.write(ch, 'expressions', { ...ex, ...groups });
  // Their names in the studio, unless the character has its own.
  const labels = E.read(ch, 'labels'), own = (labels._ || {}).expressions || {};
  E.write(ch, 'labels', { ...labels, _: { ...labels._, expressions: { ...Object.fromEntries(Object.keys(groups).map((g) => [g, NAMES[g]])), ...own } } });
  return { added, groups };
}

// Take them out again: the parts, their groups and any picks of them.
function remove(cfg, ch) {
  const E = require('./edits'), charDir = path.dirname(ch.rig);
  const ex = E.read(ch, 'expressions'), pe = PE.read(charDir), gone = [];
  for (const [g, d] of Object.entries(ex)) {
    if (!Array.isArray(d.turn)) continue;
    for (const p of Object.values(d.options).flat()) if (pe.parts[p] && pe.parts[p].add) { delete pe.parts[p]; fs.rmSync(PE.svgOf(charDir, p), { force: true }); gone.push(p); }
    delete ex[g];
    const labels = E.read(ch, 'labels'), names = (labels._ || {}).expressions;
    if (names && names[g]) {
      delete names[g];
      if (!Object.keys(names).length) delete labels._.expressions;
      if (!Object.keys(labels._).length) delete labels._;
      E.write(ch, 'labels', labels);
    }
    const poses = E.read(ch, 'poses'); let hit = false;
    for (const [n, e] of Object.entries(poses)) {
      if (e.switches && e.switches[g] !== undefined) { delete e.switches[g]; if (!Object.keys(e.switches).length) delete e.switches; hit = true; }
      for (const p of gone) if (e.parts && e.parts[p]) { delete e.parts[p]; hit = true; }
      if (!Object.keys(e).length) delete poses[n];
    }
    if (hit) E.write(ch, 'poses', poses);
  }
  if (!gone.length) throw new Error(`${ch.name} has no two-sided hands`);
  if (pe.order) pe.order = pe.order.filter((n) => !gone.includes(String(n).split('|').pop()));
  PE.write(charDir, pe); E.write(ch, 'expressions', ex);
  return { removed: gone };
}

// The colours at the arm's end: the filled shape that reaches the tip, and the
// arm's line, in stage pixels.
function endPaint(root, fore, tip, k, ss) {
  let node = null; const walk = (n) => { if (n.kind !== 'part') return; if (n.name === fore) node = n; n.children.forEach(walk); }; walk(root);
  const out = { fill: '#F6F1E6', ink: '#28323C', width: 5 };
  let best = Infinity;
  for (const s of node.children) {
    const p = s.paint; if (!p) continue;
    if (p.stroke && p.width) { out.ink = p.stroke; out.width = p.width / k / ss; }
    if (!p.fill || p.fill === 'none') continue;
    const pts = (s.paths || []).flatMap((q) => [q.start, ...q.segs.map((x) => x.p)]);
    const d = Math.min(Infinity, ...pts.map((q) => Math.hypot(q[0] - tip[0], q[1] - tip[1])));
    if (d <= best) { best = d; out.fill = p.fill; }
  }
  return out;
}

// Which side shows over a state, from the forearm's way: keys [{t, v}].
// turn: [{part, tip, down, up}]; world: (part, t) -> the part's turn in degrees.
// It changes past 20 degrees over or under level, so it doesn't flicker there.
function turnKeys(turn, { parts, inView, world }) {
  const x = turn.find((q) => parts[q.part] && parts[q.tip] && inView(q.part));
  if (!x) return null;
  if (x.up === x.down) return [{ t: 0, v: x.down }];
  const a = parts[x.part].pivot, b = parts[x.tip].pivot, rest = (Math.atan2(b[1] - a[1], b[0] - a[0]) * 180) / Math.PI;
  const N = 60, keys = [];
  const LIM = Math.sin((20 * Math.PI) / 180);
  let up = null;
  for (let i = 0; i <= N; i++) {
    const y = Math.sin(((rest + world(x.part, i / N)) * Math.PI) / 180); // down: 1
    const was = up;
    up = y < -LIM ? true : y > LIM ? false : up === null ? y < 0 : up;
    if (up !== was) keys.push({ t: +(i / N).toFixed(4), v: up ? x.up : x.down });
  }
  return keys;
}

module.exports = { add, remove, armsOf, looks, turnKeys };
