// `rigkit gait`: what makes a walk or run look wrong, measured from the pose
// table and the drawing (no browser). Each finding says what to change.
//
//   skate      a planted foot doesn't move in a straight line at one speed
//              (eased), or at a different speed from the ground
//   airborne   both feet off the ground at once in a walk
//   arms       an arm swings forward with the foot on its own side
//   facing     a front or back view whose face looks to one side
//   feet-turn  front or back feet drawn pointing to one side
//   hidden     a foot mostly covered by parts drawn in front of it
//
// Travel direction per view, in the view's own drawing (screen x right, y
// down): from its name (side/right +x, left -x, down/front +y, up/back -y,
// and diagonals like downRight (1,1)), or the character option
// gait: { axes: { dr: [1, 1], front: '+y', idle: null }, ground: { walk: 92 } }
// (a vector, '+x'/'-y', or null for a view nobody walks in). Only the views a
// walk shows are checked; one whose direction is unknown is reported.
// (ground: rig units the character travels per cycle). The topdown preset
// sets ground on walk and run when it's given `step`.
'use strict';
const { load, setupFor, readRig } = require('./config');
const { resolve } = require('./states');
const { valueAt } = require('./svg');

// A view's travel direction as a unit vector [dx, dy], or null.
function dirOf(view, given) {
  if (given === null) return null;
  if (Array.isArray(given)) { const n = Math.hypot(given[0], given[1]); return n > 1e-9 ? [given[0] / n, given[1] / n] : null; }
  if (typeof given === 'string') { const m = /^([+-])([xy])$/.exec(given); if (!m) throw new Error(`gait.axes: "${given}" is '+x', '-x', '+y', '-y' or [dx, dy]`); const v = m[1] === '-' ? -1 : 1; return m[2] === 'x' ? [v, 0] : [0, v]; }
  const n = view.replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase();
  const x = /right|side|east/.test(n) ? 1 : /left|west/.test(n) ? -1 : 0;
  const y = /down|front|south/.test(n) ? 1 : /up\b|^up|back|north/.test(n) ? -1 : 0;
  if (!x && !y) return undefined;
  const l = Math.hypot(x, y);
  return [x / l, y / l];
}
const isSide = (d) => d && Math.abs(d[1]) < 1e-6;
const FEET = /foot|shoe|boot|paw/i;
const ARMS = /arm|hand/i;
const FACE = /eye|pupil|face|nose|mouth|brow|moust/i;

// 2D affine matrices [a b c d e f] as in SVG.
const mul = (m, n) => [m[0] * n[0] + m[2] * n[1], m[1] * n[0] + m[3] * n[1], m[0] * n[2] + m[2] * n[3], m[1] * n[2] + m[3] * n[3], m[0] * n[4] + m[2] * n[5] + m[4], m[1] * n[4] + m[3] * n[5] + m[5]];
const T = (x, y) => [1, 0, 0, 1, x, y];
const R = (deg) => { const r = (deg * Math.PI) / 180; return [Math.cos(r), Math.sin(r), -Math.sin(r), Math.cos(r), 0, 0]; };
const S = (x, y) => [x, 0, 0, y, 0, 0];
const ap = (m, [x, y]) => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];

// A path as a polygon (curves sampled).
function polygon(path) {
  const pts = [path.start];
  let p0 = path.start;
  for (const s of path.segs) {
    if (s.c1) for (let i = 1; i <= 8; i++) {
      const t = i / 8, u = 1 - t;
      pts.push([u ** 3 * p0[0] + 3 * u * u * t * s.c1[0] + 3 * u * t * t * s.c2[0] + t ** 3 * s.p[0], u ** 3 * p0[1] + 3 * u * u * t * s.c1[1] + 3 * u * t * t * s.c2[1] + t ** 3 * s.p[1]]);
    }
    else pts.push(s.p);
    p0 = s.p;
  }
  return pts;
}
const inside = (pt, poly) => {
  let c = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i], [xj, yj] = poly[j];
    if (yi > pt[1] !== yj > pt[1] && pt[0] < ((xj - xi) * (pt[1] - yi)) / (yj - yi) + xi) c = !c;
  }
  return c;
};
const bbox = (pts) => pts.reduce((b, [x, y]) => [Math.min(b[0], x), Math.min(b[1], y), Math.max(b[2], x), Math.max(b[3], y)], [Infinity, Infinity, -Infinity, -Infinity]);
const area = (poly) => Math.abs(poly.reduce((a, p, i) => { const q = poly[(i + 1) % poly.length]; return a + p[0] * q[1] - q[0] * p[1]; }, 0)) / 2;
const centroid = (poly) => { const b = bbox(poly); return [(b[0] + b[2]) / 2, (b[1] + b[3]) / 2]; };
const lum = (hex) => { const m = /^#?([0-9a-f]{6})$/i.exec(hex || ''); if (!m) return 1; const v = parseInt(m[1], 16); return (0.299 * (v >> 16) + 0.587 * ((v >> 8) & 255) + 0.114 * (v & 255)) / 255; };
const filled = (shape) => shape.paint && shape.paint.fill && shape.paint.fill !== 'none';

// The view's parts in drawing order (later draws on top), with parents.
function flatten(root) {
  const parts = [], shapes = [];
  const walk = (n, parent) => {
    if (n.kind !== 'part') { if (n.paths && !n.maskName) shapes.push({ node: n, owner: parent }); return; }
    parts.push({ name: n.name, pivot: n.pivot, parent, node: n });
    for (const c of n.children) walk(c, n.name);
  };
  walk(root, null);
  return { parts, shapes };
}

function analyse(cfg, ch, { states: only } = {}) {
  const rig = readRig(ch);
  const Rz = resolve(rig, setupFor(cfg, ch), ch.options);
  const opt = (ch.options && ch.options.gait) || {};
  const axes = {};
  for (const v of Object.keys(rig.views || { main: 1 })) axes[v] = dirOf(v, opt.axes && Object.prototype.hasOwnProperty.call(opt.axes, v) ? opt.axes[v] : undefined);
  const findings = [];
  const add = (kind, where, text, fix) => findings.push({ kind, where, text, fix });
  const views = rig.views || { main: rig };
  const states = Rz.states.filter((s) => (only ? only.includes(s.name) : /walk|run|jog|trot|sprint/i.test(s.name)));
  for (const n of only || []) if (!Rz.states.some((s) => s.name === n)) throw new Error(`${ch.name} has no state "${n}"`);
  const info = [];
  // The views each state shows: every view an input picks, else the state's own.
  const setup = setupFor(cfg, ch);
  const ins = (typeof setup.inputs === 'function' ? setup.inputs(ch.options) : setup.inputs) || {};
  const picked = [...new Set(Object.values(ins).filter((d) => d && d.views).flatMap((d) => d.views.map((x) => x.view)))];
  const viewsOf = (s) => (picked.length ? picked : [((setup.states || {})[s.name] || {}).view || Object.keys(views)[0]]);
  const coverage = {};
  for (const s of states) {
    const vs = viewsOf(s);
    coverage[s.name] = { checked: vs.filter((v) => axes[v]), unknown: vs.filter((v) => axes[v] === undefined) };
    if (coverage[s.name].unknown.length) add('coverage', `${s.name}, ${coverage[s.name].unknown.join(', ')} view${coverage[s.name].unknown.length > 1 ? 's' : ''}`, `not checked: rigkit can't tell which way the character travels in ${coverage[s.name].unknown.length > 1 ? 'these views' : 'this view'}, so their feet weren't measured`, `name the view by its direction (downRight, upLeft, side...) or set the character option gait.axes.<view> to the travel direction in that view's drawing: [dx, dy] (screen y down), e.g. [1, 1] for down-right`);
  }
  const carried = {}; // state -> {view: rig units per cycle}

  for (const [view, root] of Object.entries(views)) {
    if (!root || root.kind !== 'part') continue;
    const vStates = states.filter((s) => viewsOf(s).includes(view));
    if (!vStates.length) continue;
    const { parts, shapes } = flatten(root);
    const byName = Object.fromEntries(parts.map((p) => [p.name, p]));
    const chain = (name) => { const out = []; for (let p = byName[name]; p; p = byName[p.parent]) out.unshift(p); return out; };
    const matrixAt = (name, s, t, upTo = Infinity) => {
      let m = T(0, 0);
      for (const p of chain(name).slice(0, upTo)) {
        const c = {};
        for (const [k, v] of Object.entries((s && s.full && s.full[p.name]) || {})) c[k] = valueAt(v, t, s.entry.frames);
        const [px, py] = p.pivot;
        m = mul(m, mul(T(px + (c.x || 0), py + (c.y || 0)), mul(R(c.rot || 0), mul(S(c.sx == null ? 1 : c.sx, c.sy == null ? 1 : c.sy), T(-px, -py)))));
      }
      return m;
    };
    // What touches the ground: feet; else shins; else the lowest leg segments.
    const pick = (re) => parts.filter((p) => re.test(p.name) && !/shadow/i.test(p.name));
    let feet = pick(FEET);
    if (!feet.length) feet = pick(/shin|calf|lowerleg/i);
    if (!feet.length) feet = pick(/leg/i).filter((p) => !parts.some((q) => q.parent === p.name && /leg|shin/i.test(q.name)));
    // Shapes under a part hidden at rest (an expression option, a sweat drop) don't count.
    const rootName = parts[0] && parts[0].name;
    const shown = (sh) => { for (let o = sh.owner; o && o !== rootName; o = byName[o] && byName[o].parent) if (Rz.parts[o] && Rz.parts[o].opacity === 0) return false; return true; };
    const polysOf = (name) => shapes.filter((s) => { if (!shown(s)) return false; for (let o = s.owner; o; o = byName[o] && byName[o].parent) if (o === name) return true; return false; });

    // Drawing: a front/back view's face and feet.
    if (/down|front|up|back/i.test(view)) {
      const head = parts.find((p) => /head/i.test(p.name) && !/^s/.test(p.name.replace(/^u/, '')));
      // Only a view the character walks towards the camera in (a walk's view with axis +y).
      if (head && axes[view] && axes[view][1] > 0.7) {
        const own = polysOf(head.name).filter((s) => filled(s.node) && !/ear|hat|hair/i.test(s.owner));
        const polys = own.map((s) => ({ s, poly: polygon(s.node.paths[0]) }));
        const skull = polys.filter((p) => lum(p.s.node.paint.fill) > 0.5).sort((a, b) => area(b.poly) - area(a.poly))[0];
        if (skull) {
          const sb = bbox(skull.poly), cx = (sb[0] + sb[2]) / 2, w = sb[2] - sb[0];
          const eyeTop = Math.min(...polys.filter((p) => FACE.test(p.s.owner)).map((p) => bbox(p.poly)[1]).concat([sb[1] + w * 0.3]));
          // Eyes, nose, mouth: small shapes on the face (not the hat, hair or a scarf).
          const feats = polys.filter((p) => p !== skull && area(p.poly) < area(skull.poly) * 0.3 && (FACE.test(p.s.owner) || (bbox(p.poly)[1] >= eyeTop - 1 && bbox(p.poly)[3] <= sb[3] + 4)));
          let sx = 0, sa = 0;
          for (const f of feats) { const a = area(f.poly) * (lum(f.s.node.paint.fill) < 0.4 ? 2 : 1); sx += centroid(f.poly)[0] * a; sa += a; }
          if (sa) {
            const off = sx / sa - cx;
            info.push(`${view}: face features centred ${off >= 0 ? '+' : ''}${off.toFixed(1)} from the head's centre (head ${w.toFixed(0)} wide)`);
            if (Math.abs(off) > w * 0.05) add('facing', `${view} view, ${head.name}`, `the face looks ${off > 0 ? 'right' : 'left'}: its eyes, nose and mouth sit ${Math.abs(off).toFixed(1)} units ${off > 0 ? 'right' : 'left'} of the head's centre, so the character looks ${off > 0 ? 'right' : 'left'} instead of at the camera (walking towards you reads as walking ${off > 0 ? 'right' : 'left'})`, `centre the ${view} view's pupils, nose and mouth on the head (a front view looks straight at the camera; keep the turned look for the side view)`);
          }
        }
      }
      for (const f of (axes[view] && Math.abs(axes[view][1]) > 0.9 ? feet.filter((p) => FEET.test(p.name)) : [])) {
        const pts = polysOf(f.name).filter((s) => filled(s.node)).flatMap((s) => polygon(s.node.paths[0]));
        if (!pts.length) continue;
        // The sole (lowest third) shows which way a foot points.
        const b0 = bbox(pts), sole = pts.filter((p) => p[1] >= b0[3] - (b0[3] - b0[1]) * 0.35);
        const b = bbox(sole), l = f.pivot[0] - b[0], r = b[2] - f.pivot[0];
        if (b0[2] - b0[0] > 4 && (Math.min(l, r) <= 0 || Math.max(l, r) / Math.min(l, r) > 1.3)) add('feet-turn', `${view} view, ${f.name}`, `the foot reaches ${Math.max(l, r).toFixed(1)} units to the ${r > l ? 'right' : 'left'} of its ankle and ${Math.min(l, r).toFixed(1)} to the ${r > l ? 'left' : 'right'}: it points sideways, so stepping ${/up|back/i.test(view) ? 'away' : 'towards the camera'} reads as walking ${r > l ? 'right' : 'left'}`, `draw the ${view} view's feet as seen from the ${/up|back/i.test(view) ? 'back (heels)' : 'front (toe caps)'}, symmetric about the ankle; keep the profile for the side view`);
      }
    }

    const dir = axes[view];
    for (const s of vStates) {
      const N = s.entry.frames;
      if (!(N > 1)) continue;
      const run = /run|sprint|jog/i.test(s.name);
      const where = `${s.name}, ${view} view`;
      // Hidden feet: sample points inside each foot; covered if inside a filled shape drawn later.
      if (/down|front|up|back/i.test(view) && feet.length) {
        const order = shapes.map((x) => x.node);
        for (const f of feet) {
          const own = polysOf(f.name).filter((x) => filled(x.node));
          if (!own.length) continue;
          const last = Math.max(...own.map((x) => order.indexOf(x.node)));
          const covers = shapes.filter((x, i) => i > last && filled(x.node) && shown(x) && !polysOf(f.name).includes(x));
          let hiddenFrames = 0;
          const step = Math.max(1, Math.round(N / 12));
          let total = 0;
          for (let fr = 0; fr < N; fr += step) {
            total++;
            const t = fr / N;
            const fm = matrixAt(f.name, s, t);
            const fpolys = own.map((x) => polygon(x.node.paths[0]).map((p) => ap(fm, p)));
            const cpolys = covers.map((x) => polygon(x.node.paths[0]).map((p) => ap(matrixAt(x.owner, s, t), p)));
            const b = bbox(fpolys.flat());
            let inFoot = 0, seen = 0;
            for (let i = 0; i < 8; i++) for (let j = 0; j < 8; j++) {
              const pt = [b[0] + ((i + 0.5) * (b[2] - b[0])) / 8, b[1] + ((j + 0.5) * (b[3] - b[1])) / 8];
              if (!fpolys.some((p) => inside(pt, p))) continue;
              inFoot++;
              if (!cpolys.some((p) => inside(pt, p))) seen++;
            }
            if (inFoot && seen / inFoot < 0.25) hiddenFrames++;
          }
          if (hiddenFrames / total > 0.3) add('hidden', `${where}, ${f.name}`, `${f.name} is mostly hidden (under 25% visible) in ${Math.round((100 * hiddenFrames) / total)}% of the cycle, so the walk reads as hopping on one foot`, `keep the feet visible through the step: draw them in front of the hem (Parts order), shorten or open the hem, or step less far up the screen (a smaller \`step\`/stride)`);
        }
      }
      if (!dir) continue;
      // k 0: travel is level (a side view; lifting is up the screen, apart from
      // travel); else lifting and travel share the screen's y.
      const k = isSide(dir) ? 0 : 1, sign = Math.sign(dir[0]) || 1;
      // Feet along the travel axis, per frame (the ankle, in the view's space).
      const tracks = feet.map((f) => {
        // The contact point: the bottom of its drawing (the sole), else its pivot.
        const pts = shapes.filter((x) => x.owner === f.name && x.node.paths).flatMap((x) => polygon(x.node.paths[0]));
        const b = pts.length ? bbox(pts) : null;
        const contact = b ? [(b[0] + b[2]) / 2, b[3]] : f.pivot;
        const pos = [];
        for (let fr = 0; fr <= N; fr++) pos.push(ap(matrixAt(f.name, s, fr / N), contact));
        return { f, along: pos.map((p) => p[0] * dir[0] + p[1] * dir[1]), across: pos.map((p) => -p[0] * dir[1] + p[1] * dir[0]), pos };
      });
      // On the ground: the longest run of frames moving backwards (against travel),
      // its ends trimmed (a foot leaves and lands moving with the ground).
      // raw: untrimmed, for 'both feet up'.
      const stanceOf = (tr, raw = false) => {
        const back = tr.along.slice(0, N).map((v, i) => tr.along[i + 1] - v < -1e-6);
        let best = [0, 0];
        for (let i = 0; i < N; i++) { let j = 0; while (j < N && back[(i + j) % N]) j++; if (j > best[1]) best = [i, j]; if (j === N) break; }
        const trim = raw ? 0 : Math.floor(best[1] * 0.15);
        const on = Array(N).fill(false);
        for (let j = trim; j < best[1] - trim; j++) on[(best[0] + j) % N] = true;
        return on;
      };
      // Share of the cycle a foot is down, untrimmed (front/back) or at its lowest (side).
      const stanceShareOf = (tr) => { const back = tr.along.slice(0, N).map((v, i) => tr.along[i + 1] - v < -1e-6); let best = 0; for (let i = 0; i < N; i++) { let j = 0; while (j < N && back[(i + j) % N]) j++; best = Math.max(best, j); if (j === N) break; } return best / N; };
      const groundPerCycle = (s.entry.ground != null ? s.entry.ground : opt.ground && opt.ground[s.name]);
      const implied = [];
      const moon = [];
      for (const tr of tracks) {
        const st = stanceOf(tr);
        const vs = st.map((on, i) => (on ? tr.along[i + 1] - tr.along[i] : null)).filter((v) => v != null);
        if (vs.length < 3) continue;
        const inner = vs.slice(1, -1);
        const med = inner.slice().sort((a, b) => a - b)[Math.floor(inner.length / 2)];
        const mean = inner.reduce((a, b) => a + b, 0) / inner.length;
        const sd = Math.sqrt(inner.reduce((a, b) => a + (b - mean) ** 2, 0) / inner.length);
        // The ground moves all cycle long at the planted foot's speed.
        const travel = -med * N;
        implied.push(travel);
        const share = stanceShareOf(tr);
        info.push(`${where}: ${tr.f.name} on the ground ${Math.round(share * 100)}% of the cycle, at ${(-med).toFixed(2)} units a frame`);
        // Front and back: the longest stretch at one steady speed, against the
        // whole backwards run (a foot leaves and lands moving fast).
        let steady = true;
        if (k !== 0) {
          const back = tr.along.slice(0, N).map((v, i) => tr.along[i + 1] - v);
          let bestRun = 0;
          for (let i = 0; i < N; i++) { let j = 0; while (j < N && back[(i + j) % N] < 0 && Math.abs(back[(i + j) % N] - med) <= Math.abs(med) * 0.1) j++; bestRun = Math.max(bestRun, j); if (j === N) break; }
          steady = bestRun >= Math.max(3, stanceShareOf(tr) * N * 0.5);
        }
        if (k !== 0 ? !steady : Math.abs(mean) > 1e-6 && sd / Math.abs(mean) > 0.15) add('skate', `${where}, ${tr.f.name}`, `the foot changes speed while it's on the ground (it eases in and out), so it slides instead of standing still`, `move a planted foot in a straight line at one speed (linear keys), and do all easing while it's in the air; require('rigkit/motion').foot gives that path, and the topdown preset uses it`);
        // Sideways drift while planted (front, back and diagonal views; a side
        // view's 'across' is its height, checked below).
        if (k !== 0) {
          const xs = st.map((on, i) => (on ? tr.across[i] : null)).filter((v) => v != null);
          const drift = Math.max(...xs) - Math.min(...xs), along = Math.abs(med) * xs.length;
          if (xs.length > 2 && drift > Math.max(0.6, along * 0.15)) add('skate', `${where}, ${tr.f.name}`, `the planted foot slides ${drift.toFixed(1)} units sideways (across the direction of travel)`, `keep a planted foot on the line of travel: in this view it moves only along [${dir.map((v) => +v.toFixed(2)).join(', ')}] while it's down`);
        }
        if (k === 0) {
          // Moving back while lifted and forward while low: walking backwards.
          const all = stanceOf(tr, true), meanY = (f) => { const v = tr.pos.slice(0, N).filter((_, i) => f(all[i])).map((p) => p[1]); return v.reduce((a, b) => a + b, 0) / (v.length || 1); };
          if (meanY((x) => x) < meanY((x) => !x) - 0.5) moon.push(tr.f.name);
          const ys = st.map((on, i) => (on ? tr.pos[i][1] : null)).filter((v) => v != null);
          if (!moon.includes(tr.f.name) && ys.length > 2 && Math.max(...ys) - Math.min(...ys) > 0.6) add('skate', `${where}, ${tr.f.name}`, `the foot moves up and down by ${(Math.max(...ys) - Math.min(...ys)).toFixed(1)} units while it's on the ground`, `keep a planted foot's height still; lift it only while it swings forward`);
        }
      }
      if (implied.length) {
        const perCycle = implied.reduce((a, b) => a + b, 0) / implied.length;
        info.push(`${where}: planted feet carry the character ${perCycle.toFixed(1)} rig units per cycle${groundPerCycle ? ` (it travels ${groundPerCycle})` : ''}`);
        (carried[s.name] = carried[s.name] || { ground: groundPerCycle, views: {} }).views[view] = perCycle;
        if (moon.length) add('skate', `${where}, ${moon.join(', ')}`, `the feet move back while they're lifted and forward while they're down: the walk runs backwards (moonwalk)`, `a foot moves forward only in the air and back only while it's down (planted)`);
        // Both feet up in a walk.
        if (!run && tracks.length >= 2) {
          const sts = tracks.map((t) => stanceOf(t, true));
          const up = sts[0].map((_, i) => sts.every((x) => !x[i])).filter(Boolean).length;
          if (up / N > 0.06) add('airborne', where, `both feet are off the ground for ${Math.round((100 * up) / N)}% of the walk`, `a walk always has a foot down (each foot down about 60% of the cycle); only a run has both feet in the air`);
        }
      }
      // Arms against feet on the same side (side views: the hand forward is +travel).
      if (k === 0) {
        const sideOf = (n) => (/(N|L)$/.test(n) ? n.slice(-1) : /(F|R)$/.test(n) ? n.slice(-1) : null);
        for (const a of parts.filter((p) => ARMS.test(p.name) && sideOf(p.name))) {
          const tr = tracks.find((t) => sideOf(t.f.name) === sideOf(a.name));
          if (!tr) continue;
          const hand = [];
          for (let fr = 0; fr < N; fr++) {
            const m = matrixAt(a.name, s, fr / N);
            hand.push(sign * ap(m, [a.pivot[0], a.pivot[1] + 10])[0] - sign * ap(m, a.pivot)[0]);
          }
          const fa = tr.along.slice(0, N);
          const mh = hand.reduce((x, y) => x + y, 0) / N, mf = fa.reduce((x, y) => x + y, 0) / N;
          let num = 0, dh = 0, df = 0;
          for (let i = 0; i < N; i++) { num += (hand[i] - mh) * (fa[i] - mf); dh += (hand[i] - mh) ** 2; df += (fa[i] - mf) ** 2; }
          const corr = dh && df ? num / Math.sqrt(dh * df) : 0;
          if (corr > 0.5) add('arms', `${where}, ${a.name}`, `${a.name} swings forward with ${tr.f.name}, the foot on its own side`, `swing each arm with the opposite foot (forward as the other foot steps forward), a beat behind the legs`);
        }
      }
    }
  }
  // Per state: do the feet carry the character as far as it moves, in every view?
  for (const [st, c] of Object.entries(carried)) {
    const list = Object.entries(c.views).map(([v, d]) => `${v} ${d.toFixed(1)}`).join(', ');
    const back = Object.entries(c.views).filter(([, d]) => d <= 0).map(([v]) => v);
    if (back.length) add('skate', `${st}, ${back.join(', ')} view${back.length > 1 ? 's' : ''}`, `a planted foot moves forwards, not back: the feet walk backwards (moonwalk) against the direction of travel`, `while a foot is down it must move against travel at the ground's speed (side: towards -x; down view: up the screen; up view: down the screen), and swing forward only in the air`);
    for (const v of back) delete c.views[v];
    if (!Object.keys(c.views).length) continue;
    const ds = Object.values(c.views), lo = Math.min(...ds), hi = Math.max(...ds);
    if (hi / lo > 1.15) add('skate', st, `the views step different distances per cycle (${list} rig units), so whatever the game does, at least one view skates`, `give every view the same ground travel per step (the topdown preset does with \`step\`)`);
    if (c.ground) {
      for (const [v, d] of Object.entries(c.views)) {
        const r = d / c.ground;
        if (r < 0.85 || r > 1.15) add('skate', `${st}, ${v} view`, `the feet carry the character ${d.toFixed(1)} units per cycle but it travels ${c.ground}: the feet ${r < 1 ? 'skate forwards' : 'run on the spot'}`, `make them match: change the stride (or \`step\`), or how far the game moves the character per cycle`);
      }
    } else add('ground', st, `the feet are planted for ${list} rig units of travel per ${st} cycle, but nothing tells rigkit how far the character really moves per cycle, so skating can't be checked`, `advance the ${st} one cycle per (that distance × the art's scale) pixels moved; or tell rigkit the real distance (topdown preset: \`step\`; any character: option gait.ground.${st}) and run rigkit gait again`);
  }
  for (const [st, c] of Object.entries(coverage)) info.push(`${st}: checked the ${c.checked.join(', ') || 'no'} view${c.checked.length === 1 ? '' : 's'}${c.unknown.length ? `; not ${c.unknown.join(', ')} (no travel direction)` : ''}`);
  return { character: ch.name, findings, info, coverage };
}

function check(root, { config, only, states } = {}) {
  const cfg = load(config || require('path').join(root, 'rigkit.config.js'));
  for (const n of only || []) if (!cfg.characters.some((c) => c.name === n)) throw new Error(`no character "${n}" (${cfg.characters.map((c) => c.name).join(', ')})`);
  const chars = cfg.characters.filter((c) => !only || only.includes(c.name));
  const P = require('./project'), p = (() => { try { return P.read(config || require('path').join(root, 'rigkit.config.js')) || {}; } catch (e) { return {}; } })();
  return chars.map((c) => {
    try {
      const r = analyse(cfg, c, { states });
      // Findings the user marked as intended (rigkit project accept) are kept apart.
      const accepted = r.findings.filter((f) => P.isAccepted(p, { check: 'gait', character: c.name, view: f.where, kind: f.kind }));
      return accepted.length ? { ...r, findings: r.findings.filter((f) => !accepted.includes(f)), accepted } : r;
    } catch (e) { return { character: c.name, error: e.message, findings: [], info: [] }; }
  });
}

function report(results) {
  const out = [];
  for (const r of results) {
    if (r.error) { out.push(`${r.character}: couldn't check: ${r.error}`); continue; }
    const asIntended = r.accepted && r.accepted.length ? ` (${r.accepted.length} marked as intended)` : '';
    if (!r.findings.length) { out.push(`${r.character}: gait ok${asIntended}`); continue; }
    // The same problem in several places (views, states, left and right) once.
    const groups = new Map();
    for (const f of r.findings) {
      const key = f.kind + '|' + f.text.replace(/\b[a-z]*(foot|arm)[A-Z]?[A-Za-z]*/gi, '_').replace(/[\d.]+/g, '#') + '|' + f.fix;
      if (!groups.has(key)) groups.set(key, { ...f, wheres: [] });
      groups.get(key).wheres.push(f.where);
    }
    out.push(`${r.character}: ${groups.size} to look at${asIntended}`);
    for (const g of groups.values()) out.push(`  [${g.kind}] ${g.text}\n      where: ${g.wheres.join('; ')}\n      fix: ${g.fix}`);
  }
  if (results.some((r) => r.findings && r.findings.length)) out.push('', require('./project').REPORT_ONLY);
  return out.join('\n');
}

module.exports = { check, analyse, report };
