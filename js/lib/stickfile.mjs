// A Stick Nodes movie clip (.nodemc), project (.stknds) or figure (.nodes) as
// motion: the figure's body found from its tree (hips at the root, two legs
// going down, a spine going up to the shoulders, two arms, a head), then each
// frame's joints as a skeleton the mocap code reads like a BVH
// (mocap.js: {joints, positions}). Runs as a child process (the decoder is ESM):
//
//   node stickfile.mjs <file> [--clip N] [--figure N] [--drawn side|front]
//
// prints JSON {name, fps, frameTime, joints, positions, facing, drawn, body, notes}.
// Side-drawn figures: the limb drawn in front is the near one (the actor's left
// when facing right); the figure is turned to face right (feet or knees say which
// way it faces). Front-drawn: the limb on screen left is the actor's left.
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
const drawnOpt = opt('drawn', 'side');

const fail = (m) => { process.stderr.write(m + '\n'); process.exit(2); };
if (!file || !fs.existsSync(file)) fail('stickfile: a .nodemc, .stknds or .nodes file');

const doc = await prj.openDocument(new Uint8Array(fs.readFileSync(file)), { filename: path.basename(file) });
const notes = [];

// The frames: [{inst}] for one figure instance per frame.
let frames = [], fps = 30, name = path.basename(file).replace(/\.[^.]+$/, '');
if (/\.nodes$/i.test(file) || !doc.movieclips || (!doc.movieclips.length && !doc.frames.length)) {
  // One figure, one pose: held for two frames.
  const fig = doc.figures ? (doc.getFigure ? doc.getFigure(0) : doc.figures[0]) : doc.figure;
  frames = [{ figure: fig, x: 0, y: 0 }, { figure: fig, x: 0, y: 0 }];
  notes.push('a figure file: one pose, held');
} else {
  const ci = opt('clip');
  const timeline = ci != null ? doc.movieclips[+ci] : doc.movieclips.length ? doc.movieclips[0] : { frames: doc.frames, fps: doc.header?.settings?.fps || 30 };
  if (!timeline) fail(`stickfile: no clip ${ci} (${doc.movieclips.length} in the file)`);
  if (doc.movieclips.length > 1 && ci == null) notes.push(`${doc.movieclips.length} clips in the file: using the first (--clip N picks another)`);
  name = timeline.name || name;
  fps = timeline.fps || 30;
  const tween = timeline.autoTween ? Math.max(0, timeline.tweenCount | 0) : 0;
  // Which figure: --figure N (its library index), else the one in most frames.
  const count = {};
  for (const fr of timeline.frames) for (const i of fr.instances) if (i.type === 0) count[i.assetIndex] = (count[i.assetIndex] || 0) + 1;
  const ids = Object.keys(count).map(Number);
  if (!ids.length) fail('stickfile: the clip has no stick figure in it (sprites only?)');
  const want = opt('figure') != null ? +opt('figure') : ids.sort((a, b) => count[b] - count[a] || a - b)[0];
  if (ids.length > 1 && opt('figure') == null) notes.push(`${ids.length} figures in the clip: using #${want} (--figure N picks another: ${ids.join(', ')})`);
  for (const fr of timeline.frames) {
    const inst = fr.instances.find((i) => i.type === 0 && i.assetIndex === want);
    if (inst) frames.push({ figure: doc.posedFigure(inst), x: inst.x || 0, y: inst.y || 0 });
    else if (frames.length) frames.push(frames[frames.length - 1]);
  }
  if (frames.length === 1) frames.push(frames[0]);
  if (tween) notes.push(`tweened (${tween} in-between frame${tween === 1 ? '' : 's'}): joints are eased between the stored frames`);
  fps = fps / (tween + 1);
}

// World positions (screen, y down) of each node's start and end, per frame.
const layouts = frames.map((f) => {
  const P = ren.layoutFigure(f.figure), out = new Map();
  for (const [id, p] of P) out.set(id, { s: [p.start.x + f.x, p.start.y - f.y], e: [p.end.x + f.x, p.end.y - f.y] });
  return out;
});
const fig0 = frames[0].figure, L0 = layouts[0];
const byId = new Map(fig0.nodes.map((n) => [n.id, n]));
const kids = new Map();
for (const n of fig0.nodes) if (n.parentId != null) { if (!kids.has(n.parentId)) kids.set(n.parentId, []); kids.get(n.parentId).push(n); }
const root = fig0.nodes[0];
const len = (n) => { const p = L0.get(n.id); return p ? Math.hypot(p.e[0] - p.s[0], p.e[1] - p.s[1]) : 0; };
const dir = (n) => { const p = L0.get(n.id); const d = [p.e[0] - p.s[0], p.e[1] - p.s[1]], l = Math.hypot(...d) || 1; return [d[0] / l, d[1] / l]; };
// Limbs are drawn segments; zero-width or static nodes are links and decoration.
const limbish = (n) => n && !n.is_static && n.kind !== 'root' && Math.abs(+n.thickness || 0) > 0 && len(n) > 1e-3;
// The drawn limb segments reached from a node, through links (not through other limbs).
const reach = (n) => { const out = []; for (const c of kids.get(n.id) || []) { if (limbish(c)) out.push(c); else if (!c.is_static || Math.abs(+c.thickness || 0) === 0) out.push(...reach(c)); } return out; };
// A chain: a limb, then its longest continuing limb, and so on.
const span = (n, seen = new Set()) => { if (seen.has(n.id)) return 0; seen.add(n.id); const next = reach(n); return len(n) + (next.length ? Math.max(...next.map((c) => span(c, seen))) : 0); };
const chain = (n) => { const out = [n]; let cur = n; for (;;) { const next = reach(cur); if (!next.length) break; cur = next.reduce((a, b) => (span(b) > span(a) ? b : a)); out.push(cur); } return out; };

// Spine: from the root, the limb chain that goes up; it ends where the arms branch.
const fromRoot = reach(root);
const up = fromRoot.filter((n) => dir(n)[1] < -0.5).sort((a, b) => span(b) - span(a));
const down = fromRoot.filter((n) => dir(n)[1] > 0.2).sort((a, b) => span(b) - span(a));
if (!up.length || down.length < 2) fail(`stickfile: couldn't find the body (a spine going up and two legs going down from the main node): ${fromRoot.length} limbs at the root`);
const spine = [up[0]];
for (;;) { const next = reach(spine[spine.length - 1]).filter((c) => dir(c)[1] < -0.6 && reach(c).length); const branches = reach(spine[spine.length - 1]).length; if (next.length !== 1 || branches > 2) break; spine.push(next[0]); }
const top = spine[spine.length - 1];
// Head: above the shoulders, the limb chain that keeps going up (a shape at its end).
const atTop = reach(top);
const shapes = new Set(['circle', 'filled-circle', 'ellipse', 'polygon']);
const headChain = atTop.filter((n) => dir(n)[1] < -0.5).map(chain).sort((a, b) => (b.some((n) => shapes.has(n.kind)) - a.some((n) => shapes.has(n.kind))) || (span(b[0]) - span(a[0])))[0];
const armHeads = atTop.filter((n) => !headChain || n !== headChain[0]).map(chain).filter((c) => c.length >= 2).sort((a, b) => span(b[0]) - span(a[0])).slice(0, 2);
if (armHeads.length < 2) fail('stickfile: couldn\'t find two arms (two limbs of two or more segments) at the top of the spine');
const legs = down.slice(0, 2).map(chain).filter((c) => c.length >= 2);
if (legs.length < 2) fail('stickfile: the legs need two segments each (thigh and shin)');

// Facing (side-drawn): toes point forward; without feet, knees bend forward.
const ptAt = (L, n, k) => L.get(n.id)[k];
let facing = 'right';
if (drawnOpt === 'side') {
  let vote = 0;
  for (const leg of legs) {
    if (leg.length >= 3) vote += Math.sign(dir(leg[2])[0]);
    else { const h = ptAt(L0, leg[0], 's'), k = ptAt(L0, leg[0], 'e'), a = ptAt(L0, leg[1], 'e'); vote += Math.sign(k[0] - (h[0] + a[0]) / 2); }
  }
  facing = vote < 0 ? 'left' : 'right';
}
// Near/far (side) by draw order; left/right (front) by where they are on screen.
const sideOf = (pair) => {
  if (drawnOpt === 'front') return [...pair].sort((a, b) => ptAt(L0, a[0], 's')[0] - ptAt(L0, b[0], 's')[0]); // [screen left, screen right]
  return [...pair].sort((a, b) => b[0].id - a[0].id); // [near (drawn in front), far]
};
const [legL, legR] = sideOf(legs), [armL, armR] = sideOf(armHeads);

// The skeleton: joint positions per frame from node starts and ends.
const J = [], at = [];
const add = (nm, parent, get, end = false) => { J.push({ name: nm, parent, end }); at.push(get); return J.length - 1; };
const hips = add('Hips', -1, (L) => ptAt(L, spine[0], 's'));
const sp = add('Spine', hips, (L) => ptAt(L, spine[0], 's'));
const head = add('Head', sp, (L) => ptAt(L, top, 'e'));
if (headChain) add('Head_end', head, (L) => ptAt(L, headChain[headChain.length - 1], 'e'), true);
else add('Head_end', head, (L) => { const a = ptAt(L, spine[0], 's'), b = ptAt(L, top, 'e'); return [2 * b[0] - a[0], 2 * b[1] - a[1]]; }, true);
const limbJoints = (c, side, names, parent) => {
  let p = parent;
  names.forEach((nm, i) => { if (i < c.length) p = add(side + nm, p, (L) => ptAt(L, c[i], 's')); });
  add(side + names[Math.min(c.length, names.length) - 1] + '_end', p, (L) => ptAt(L, c[Math.min(c.length, names.length) - 1], 'e'), true);
};
for (const [c, s] of [[legL, 'Left'], [legR, 'Right']]) limbJoints(c, s, ['UpLeg', 'Leg', 'Foot'], hips);
for (const [c, s] of [[armL, 'Left'], [armR, 'Right']]) limbJoints(c, s, ['Arm', 'ForeArm', 'Hand'], sp);

// 3D: x forward (side) or to the actor's right (front), y up; the actor's left
// side a little towards -z (side) so the mocap code sees which way it faces.
const flip = drawnOpt === 'side' && facing === 'left' ? -1 : 1;
const zOf = (nm) => (drawnOpt !== 'side' ? 0 : /^Left/.test(nm) ? -1 : /^Right/.test(nm) ? 1 : 0);
const positions = layouts.map((L) => at.map((g, i) => { const [x, y] = g(L); return [x * flip, -y, zOf(J[i].name)]; }));

const nodeList = (c) => c.map((n) => n.id);
process.stdout.write(JSON.stringify({
  name, fps, frameTime: 1 / fps, frames: positions.length, joints: J, positions, facing, drawn: drawnOpt,
  body: { spine: nodeList(spine), head: headChain ? nodeList(headChain) : [], legL: nodeList(legL), legR: nodeList(legR), armL: nodeList(armL), armR: nodeList(armR) },
  notes,
}));
