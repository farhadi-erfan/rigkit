// A Stick Nodes movie clip (.nodemc), project (.stknds) or figure (.nodes), or a
// Pivot Animator file (.piv, read by pivfile.py), as
// motion: the figure's body found in its tree, then each frame's joints as a
// skeleton the mocap code reads like a BVH (mocap.js: {joints, positions}).
// Runs as a child process (the decoder is ESM):
//
//   node stickfile.mjs <file> [--clip N] [--figure N] [--drawn side|front]
//
// prints JSON {name, fps, frameTime, joints, positions, facing, drawn, body, notes}.
//
// The body: the figure as a graph of joints (each node's end point) joined by
// its segments, wherever its main node is. Drawn segments are limbs; zero-width
// segments are links (passed through, not counted); static drawn nodes are
// decoration (ignored). The hips are a joint with two legs (two or more segments) going
// down and a spine going up to a joint with two arms (two or more segments);
// the head is what else goes up from there. Of the joints that qualify, the one
// with the longest body wins.
// Side-drawn: the limb drawn in front is the near one (the actor's left when it
// faces right), and the figure is turned to face right (toes, else knees, say
// which way it faces). Front-drawn: the limb on screen left is the actor's left.
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const here = path.dirname(fileURLToPath(import.meta.url));
const V = path.join(here, '..', 'vendor', 'sticknodes');
const prj = await import(path.join(V, 'project.mjs'));
const ren = await import(path.join(V, 'renderer.mjs'));

const argv = process.argv.slice(2);
const opt = (k, d) => { const i = argv.indexOf(`--${k}`); return i >= 0 ? argv[i + 1] : d; };
const file = argv.find((a, i) => !a.startsWith('--') && !(i && argv[i - 1].startsWith('--')));
const drawn = opt('drawn', 'side') === 'front' ? 'front' : 'side';
const fail = (m) => { process.stderr.write(`stickfile: ${m}\n`); process.exit(2); };
if (!file || !fs.existsSync(file)) fail('a .nodemc, .stknds, .nodes or .piv file');

const isPiv = /\.piv$/i.test(file);
const doc = isPiv ? null : await prj.openDocument(new Uint8Array(fs.readFileSync(file)), { filename: path.basename(file) });
const notes = [];

// World positions (screen, y down) of each node's end point; the main node's is its start.
const layout = (figure, x = 0, y = 0) => {
  const out = new Map();
  for (const [id, p] of ren.layoutFigure(figure)) out.set(id, [p.end.x + x, p.end.y - y]);
  return out;
};

function findBody(fig, L, joins = []) {
  const byId = new Map(fig.nodes.map((n) => [n.id, n]));
  const pt = (id) => L.get(id);
  const seg = (n) => { const p = pt(n.parentId), q = pt(n.id); return p && q ? Math.hypot(q[0] - p[0], q[1] - p[1]) : 0; };
  // Edges between a node and its parent: limb (drawn) or link (zero width); static: none.
  const adj = new Map();
  const link = (a, b, e) => { if (!adj.has(a)) adj.set(a, []); adj.get(a).push({ to: b, ...e }); };
  for (const n of fig.nodes) {
    if (n.parentId == null || n.kind === 'root') continue;
    const drawnSeg = Math.abs(+n.thickness || 0) > 0;
    if (n.is_static && drawnSeg) continue; // static drawn: decoration (hair, a shape doubling back)
    const e = { node: n.id, limb: drawnSeg && seg(n) > 1e-3, len: seg(n) };
    link(n.parentId, n.id, e); link(n.id, n.parentId, e);
  }
  // Figures joined to others: passed through like links.
  for (const [a, b] of joins) { const e = { node: null, limb: false, len: 0 }; link(a, b, e); link(b, a, e); }
  const nb = (v) => adj.get(v) || [];
  // The first limbs reached from v through links (not back through `from`): [{a, b, node, len}].
  const firsts = (v, from) => {
    const out = [], seen = new Set([v, from]), stack = [v];
    while (stack.length) { const a = stack.pop(); for (const e of nb(a)) { if (seen.has(e.to)) continue; if (e.limb) out.push({ a, b: e.to, node: e.node, len: e.len }); else { seen.add(e.to); stack.push(e.to); } } }
    return out;
  };
  const memo = new Map();
  // Longest drawn length onwards from limb a->b.
  const reachLen = (a, b) => { const k = `${a}>${b}`; if (memo.has(k)) return memo.get(k); memo.set(k, 0); const v = Math.max(0, ...firsts(b, a).map((f) => f.len + reachLen(f.a, f.b))); memo.set(k, v); return v; };
  // A chain from its first limb: then the longest continuation, limb by limb, never
  // through a limb in `avoid` (another body part's) or back to a joint it has passed.
  const chain = (f, avoid = new Set()) => {
    if (avoid.has(f.node)) return [];
    const out = [f], seen = new Set([f.a, f.b]); let cur = f;
    for (;;) {
      const dc = dir(cur);
      // Not folding straight back on itself (a leg doesn't continue up the spine).
      const nx = firsts(cur.b, cur.a).filter((x) => !avoid.has(x.node) && !seen.has(x.b) && !out.some((o) => o.node === x.node) && (x.len < 1e-6 || dir(x)[0] * dc[0] + dir(x)[1] * dc[1] > -0.85));
      if (!nx.length || out.length > 64) break;
      cur = nx.reduce((x, y) => (y.len + reachLen(y.a, y.b) > x.len + reachLen(x.a, x.b) ? y : x));
      out.push(cur); seen.add(cur.b);
    }
    return out;
  };
  const nodesOf = (...cs) => new Set(cs.flat().filter(Boolean).map((f) => f.node));
  const dir = (f) => { const p = pt(f.a), q = pt(f.b), l = Math.hypot(q[0] - p[0], q[1] - p[1]) || 1; return [(q[0] - p[0]) / l, (q[1] - p[1]) / l]; };
  const total = (c) => c.reduce((s, f) => s + f.len, 0);
  const shapes = new Set(['circle', 'filled-circle', 'ellipse', 'polygon']);
  let best = null;
  for (const h of adj.keys()) {
    const out = firsts(h, null);
    if (out.length < 3) continue;
    // Two legs down (the longest first), not sharing a limb.
    const downs = out.filter((f) => dir(f)[1] > 0.2).map((f) => chain(f)).filter((c) => c.length >= 2).sort((x, y) => total(y) - total(x));
    if (!downs.length) continue;
    const leg2 = downs.slice(1).map((c) => chain(c[0], nodesOf(downs[0]))).filter((c) => c.length >= 2).sort((x, y) => total(y) - total(x))[0];
    if (!leg2) continue;
    const legs = [downs[0], leg2], legN = nodesOf(...legs);
    for (const up of out.filter((f) => dir(f)[1] < -0.5 && !legN.has(f.node))) {
      // Up the spine to the first joint with two arms.
      let cur = up, spine = [up], found = null;
      for (let k = 0; k < 8 && !found; k++) {
        const avoid = nodesOf(...legs, spine);
        const nx = firsts(cur.b, cur.a).filter((f) => !avoid.has(f.node));
        const a1 = nx.map((f) => chain(f, avoid)).filter((c) => c.length >= 2 && dir(c[0])[1] > -0.8).sort((x, y) => total(y) - total(x))[0];
        const a2 = a1 && nx.filter((f) => f.node !== a1[0].node).map((f) => chain(f, nodesOf(...legs, spine, a1))).filter((c) => c.length >= 2 && dir(c[0])[1] > -0.8).sort((x, y) => total(y) - total(x))[0];
        if (a2) { found = { top: cur.b, arms: [a1, a2], nx }; break; }
        const cont = nx.filter((f) => dir(f)[1] < -0.3).sort((x, y) => reachLen(y.a, y.b) - reachLen(x.a, x.b))[0];
        if (!cont) break;
        spine.push(cont); cur = cont;
      }
      if (!found) continue;
      const arms = found.arms, used = nodesOf(...legs, spine, ...arms);
      const head = found.nx.filter((f) => !used.has(f.node) && dir(f)[1] < -0.3).map((f) => chain(f, used)).filter((c) => c.length)
        .sort((x, y) => (y.some((f) => shapes.has(byId.get(f.node).kind)) - x.some((f) => shapes.has(byId.get(f.node).kind))) || (total(y) - total(x)))[0] || null;
      const score = total(legs[0]) + total(legs[1]) + total(arms[0]) + total(arms[1]) + total(spine);
      if (!best || score > best.score) best = { hips: h, spine, top: found.top, head, legs, arms, score };
    }
  }
  return best;
}

// The frames: [{figure, x, y}] for one figure instance per frame.
let frames = [], fps = 30, name = path.basename(file).replace(/\.[^.]+$/, ''), body = null, pivLayouts = null;
let drawOrder = (id) => id; // draw order: higher is in front
if (isPiv) {
  // Pivot: read by pivfile.py (python3), each object's segments and eased frames.
  const { spawnSync } = await import('child_process');
  const r = spawnSync(process.env.PYTHON || 'python3', ['-I', path.join(here, 'pivfile.py'), file], { encoding: 'utf8', maxBuffer: 1 << 28 });
  if (r.error) fail(`Pivot files need python3 (${r.error.message})`);
  if (r.status !== 0) fail((r.stderr || 'pivfile failed').trim().replace(/^pivfile: /, ''));
  const piv = JSON.parse(r.stdout);
  name = piv.name; fps = piv.fps; notes.push(...piv.notes);
  const toMap = (fr) => new Map(Object.entries(fr).map(([k, v]) => [+k, v]));
  const figs = piv.figures.map((f, i) => ({ ...f, i })).sort((a, b) => b.frames.length - a.frames.length || b.nodes.length - a.nodes.length);
  if (!figs.length) fail('no figures in the file');
  const want = opt('figure');
  let pick = null;
  if (want != null) { pick = piv.figures[+want]; if (!pick) fail(`no figure ${want} (0-${piv.figures.length - 1})`); body = findBody(pick, toMap(pick.frames[0])); }
  else for (const f of figs) { const b = findBody(f, toMap(f.frames[0])); if (b) { pick = f; body = b; break; } }
  if (pick) {
    if (piv.figures.length > 1) notes.push(`${piv.figures.length} figures in the file: using ${pick.label}${want == null ? ', the first with a body' : ''} (--figure N picks another: ${piv.figures.map((f, i) => `${i} ${f.label}`).join(', ')})`);
    pivLayouts = pick.frames.map(toMap);
    if (pivLayouts.length === 1) pivLayouts.push(pivLayouts[0]);
    const z = new Map(pick.nodes.map((n) => [n.id, n.z]));
    drawOrder = (id) => z.get(id) ?? id;
  }
} else if (/\.nodes$/i.test(file)) {
  const fig = doc.figure || (doc.getFigure ? doc.getFigure(0) : doc.figures[0]);
  body = findBody(fig, layout(fig));
  frames = [{ figure: fig, x: 0, y: 0 }, { figure: fig, x: 0, y: 0 }];
  notes.push('a figure file: one pose, held');
} else {
  const ci = opt('clip');
  const timeline = ci != null ? doc.movieclips[+ci] : doc.movieclips.length ? doc.movieclips[0] : { frames: doc.frames, fps: doc.header?.settings?.fps || 30 };
  if (!timeline) fail(`no clip ${ci} (${doc.movieclips.length} in the file)`);
  if (doc.movieclips.length > 1 && ci == null) notes.push(`${doc.movieclips.length} clips in the file: using the first (--clip N picks another)`);
  name = timeline.name || name;
  fps = timeline.fps || 30;
  const tween = timeline.autoTween ? Math.max(0, timeline.tweenCount | 0) : 0;
  // Which figure: --figure N, else of those in the most frames, the biggest one with a body.
  const count = {}, size = {};
  for (const fr of timeline.frames) for (const i of fr.instances) if (i.type === 0) { count[i.assetIndex] = (count[i.assetIndex] || 0) + 1; size[i.assetIndex] = Math.max(size[i.assetIndex] || 0, i.nodeCount || 0); }
  const ids = Object.keys(count).map(Number).sort((a, b) => count[b] - count[a] || size[b] - size[a] || a - b);
  if (!ids.length) fail('the clip has no stick figure in it (sprites only?)');
  const first = (id) => { for (const fr of timeline.frames) { const inst = fr.instances.find((i) => i.type === 0 && i.assetIndex === id); if (inst) return inst; } return null; };
  let want = opt('figure') != null ? +opt('figure') : null;
  if (want != null) { const inst = first(want); if (!inst) fail(`no figure ${want} in the clip (${ids.join(', ')})`); const f = doc.posedFigure(inst); body = findBody(f, layout(f)); }
  else for (const id of ids) { const f = doc.posedFigure(first(id)); const b = findBody(f, layout(f)); if (b) { want = id; body = b; break; } }
  // Joined figures (a character built from pieces): when no one figure has a body, the
  // clip's figures as one, each figure's main node joined to the joint of another it sits on.
  let joined = null;
  if (want == null && opt('figure') == null) {
    const keyOf = (i) => `${i.assetIndex}.${i.id}`;
    const fr0 = timeline.frames.find((fr) => fr.instances.some((i) => i.type === 0));
    const insts = fr0.instances.filter((i) => i.type === 0);
    const merged = (fr, prev) => {
      const m = new Map();
      insts.forEach((inst, k) => {
        const cur = fr.instances.find((i) => i.type === 0 && keyOf(i) === keyOf(inst));
        if (!cur) { if (prev) for (const [id, v] of prev) if (id.startsWith(`${k}:`)) m.set(id, v); return; }
        for (const [id, v] of layout(doc.posedFigure(cur), cur.x || 0, cur.y || 0)) m.set(`${k}:${id}`, v);
      });
      return m;
    };
    const nodes = [];
    insts.forEach((inst, k) => { for (const n of doc.posedFigure(inst).nodes) nodes.push({ ...n, id: `${k}:${n.id}`, parentId: n.parentId == null ? null : `${k}:${n.parentId}`, z: k * 1e6 + n.id }); });
    const M0 = merged(fr0);
    const ys = [...M0.values()].map((v) => v[1]), tol = Math.max(2, 0.02 * (Math.max(...ys) - Math.min(...ys)));
    const joins = [];
    for (const n of nodes) if (n.kind === 'root') {
      const k = n.id.split(':')[0], r = M0.get(n.id);
      for (const [id, v] of M0) if (id.split(':')[0] !== k && Math.hypot(v[0] - r[0], v[1] - r[1]) <= tol) joins.push([n.id, id]);
    }
    const b = joins.length ? findBody({ nodes }, M0, joins) : null;
    if (b) {
      body = b; joined = { nodes, merged, fr0 };
      const z = new Map(nodes.map((n) => [n.id, n.z]));
      drawOrder = (id) => z.get(id) ?? 0;
      notes.push(`no one figure has a body: ${insts.length} figures read as one, joined at ${joins.length} point${joins.length === 1 ? '' : 's'}`);
    }
  }
  if (want == null) want = ids[0];
  if (ids.length > 1 && opt('figure') == null && body && !joined) notes.push(`${ids.length} figures in the clip: using #${want}, the first with a body (--figure N picks another: ${ids.join(', ')})`);
  if (joined) { let prev = null; for (const fr of timeline.frames) { prev = joined.merged(fr, prev); (pivLayouts = pivLayouts || []).push(prev); } if (pivLayouts.length === 1) pivLayouts.push(pivLayouts[0]); }
  else for (const fr of timeline.frames) {
    const inst = fr.instances.find((i) => i.type === 0 && i.assetIndex === want);
    if (inst) frames.push({ figure: doc.posedFigure(inst), x: inst.x || 0, y: inst.y || 0 });
    else if (frames.length) frames.push(frames[frames.length - 1]);
  }
  if (frames.length === 1) frames.push(frames[0]);
  if (tween) notes.push(`tweened (${tween} in-between frame${tween === 1 ? '' : 's'}): joints are eased between the stored frames`);
  fps = fps / (tween + 1);
}
if (!body) fail('couldn\'t find a body in the figure: a joint with two legs (two or more drawn segments each) going down and a spine going up to two arms. Static and zero-width nodes don\'t count');

const layouts = pivLayouts || frames.map((f) => layout(f.figure, f.x, f.y));
const L0 = layouts[0];
// Facing (side): toes point forward; without feet, knees bend forward.
let facing = 'right';
if (drawn === 'side') {
  let vote = 0;
  for (const leg of body.legs) {
    if (leg.length >= 3) { const a = L0.get(leg[2].a), b = L0.get(leg[2].b); vote += Math.sign(b[0] - a[0]); }
    else { const h = L0.get(leg[0].a), k = L0.get(leg[0].b), a = L0.get(leg[1].b); vote += Math.sign(k[0] - (h[0] + a[0]) / 2); }
  }
  facing = vote < 0 ? 'left' : 'right';
}
// Near/far (side) by draw order; left/right (front) by where they start on screen.
const order = (pair) => (drawn === 'front' ? [...pair].sort((a, b) => L0.get(a[0].a)[0] - L0.get(b[0].a)[0]) : [...pair].sort((a, b) => drawOrder(b[0].node) - drawOrder(a[0].node)));
const [legL, legR] = order(body.legs), [armL, armR] = order(body.arms);

// The skeleton: joint positions per frame.
const J = [], at = [];
const add = (nm, parent, v, end = false) => { J.push({ name: nm, parent, end }); at.push(v); return J.length - 1; };
const hips = add('Hips', -1, body.hips);
const sp = add('Spine', hips, body.hips);
const head = add('Head', sp, body.top);
const headEnd = body.head ? body.head[body.head.length - 1].b : null;
add('Head_end', head, headEnd ?? -1, true);
const limb = (c, side, names, parent) => {
  let p = parent;
  const n = Math.min(c.length, names.length);
  for (let i = 0; i < n; i++) p = add(side + names[i], p, c[i].a);
  add(side + names[n - 1] + '_end', p, c[n - 1].b, true);
};
for (const [c, s] of [[legL, 'Left'], [legR, 'Right']]) limb(c, s, ['UpLeg', 'Leg', 'Foot'], hips);
for (const [c, s] of [[armL, 'Left'], [armR, 'Right']]) limb(c, s, ['Arm', 'ForeArm', 'Hand'], sp);

// 3D: x forward (side) or to the actor's right (front), y up; the actor's left
// side a little towards -z (side) so the mocap code sees which way it faces.
const flip = drawn === 'side' && facing === 'left' ? -1 : 1;
const zOf = (nm) => (drawn !== 'side' ? 0 : /^Left/.test(nm) ? -1 : /^Right/.test(nm) ? 1 : 0);
const positions = layouts.map((L) => at.map((v, i) => {
  // No head chain: the head end continues the spine.
  const [x, y] = v === -1 ? (() => { const a = L.get(body.hips), b = L.get(body.top); return [2 * b[0] - a[0], 2 * b[1] - a[1]]; })() : L.get(v);
  return [x * flip, -y, zOf(J[i].name)];
}));

const ids = (c) => c.map((f) => f.node);
process.stdout.write(JSON.stringify({
  name, fps, frameTime: 1 / fps, frames: positions.length, joints: J, positions, facing, drawn, format: isPiv ? 'Pivot' : 'Stick Nodes',
  body: { spine: ids(body.spine), head: body.head ? ids(body.head) : [], legL: ids(legL), legR: ids(legR), armL: ids(armL), armR: ids(armR) },
  notes,
}));
