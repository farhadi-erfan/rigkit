// Touches: where a captured person's hand touched their body (head, face,
// chest, a hip, a knee, the other shoulder) or the other hand, the character's
// hand goes to the same spot of its own body. Copying limb angles alone misses
// it when the character is built differently (short arms, a big head): the
// angles are right and the hand lands at the chin.
//
// The way animation tools do it (body-surface or "egocentric" retargeting):
// each hand is measured from the nearby landmarks of the person's body, in
// that body part's own size (head widths, torso lengths); the same landmarks
// on the character, at its sizes, give where its hand goes. Near landmarks
// weigh more, and the arm (upper arm and forearm) is bent to put the hand
// there, blended in and out with how close the person's hand was.
//
// Front-like views: the picture is the view, drawn like a mirror (the person's
// left drives the L parts, on screen left), so picture x is flipped.
// Side views: filmed from the side, the picture is the view too, turned to
// face the character's way. Filmed face on, how close a hand is comes from the
// picture and where it goes from the tracker's depth, which is a guess: enough
// to land on the front of the body rather than beside it.
'use strict';
const PR = require('../../editor/props');

const deg = (r) => (r * 180) / Math.PI;
const rad = (d) => (d * Math.PI) / 180;
const wrap = (d) => ((d + 180) % 360 + 360) % 360 - 180;
const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
const mid = (a, b) => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
const lerp = (a, b, u) => [a[0] + (b[0] - a[0]) * u, a[1] + (b[1] - a[1]) * u];
const angleOf = (from, to) => deg(Math.atan2(to[1] - from[1], to[0] - from[0]));
const smooth = (x) => x * x * (3 - 2 * x);
const fade = (v, full, none) => (v <= full ? 1 : v >= none ? 0 : smooth((none - v) / (none - full)));

// The touches: how close counts fully, how close counts at all, in the
// landmark's own size (head widths for the head and face, torso lengths for the body).
const TOUCH = {
  head: [0.9, 1.5], face: [0.45, 0.8], chest: [0.25, 0.4], hip: [0.22, 0.38], knee: [0.22, 0.38], shoulder: [0.18, 0.32], hands: [0.35, 0.6],
};
const SAY = { head: 'a hand on the head', face: 'a hand to the face', chest: 'a hand on the chest', hip: 'hands on the hips', knee: 'hands on the knees', shoulder: 'a hand on the other shoulder', hands: 'hands together' };

// ---- the character -----------------------------------------------------------
function pointsOf(shape) {
  const out = [];
  if (shape.paths) for (const p of shape.paths) {
    out.push(p.start);
    let p0 = p.start;
    for (const s of p.segs) {
      if (s.c1) for (let i = 1; i <= 6; i++) { const t = i / 6, u = 1 - t; out.push([0, 1].map((d) => u ** 3 * p0[d] + 3 * u * u * t * s.c1[d] + 3 * u * t * t * s.c2[d] + t ** 3 * s.p[d])); }
      else out.push(s.p);
      p0 = s.p;
    }
  }
  if (shape.kind === 'ellipse') out.push([shape.cx - shape.rx, shape.cy], [shape.cx + shape.rx, shape.cy], [shape.cx, shape.cy - shape.ry], [shape.cx, shape.cy + shape.ry]);
  if (shape.kind === 'rect') out.push([shape.x, shape.y], [shape.x + shape.w, shape.y + shape.h]);
  if (shape.points) out.push(...shape.points);
  return out;
}

// The view's parts: pivot, own outline points, parent, children.
function geometry(root) {
  const parts = {};
  const walk = (n, parent) => {
    if (n.kind !== 'part') return;
    parts[n.name] = { name: n.name, pivot: n.pivot, parent, points: n.children.filter((c) => c.kind !== 'part' && !c.maskName).flatMap(pointsOf), kids: n.children.filter((c) => c.kind === 'part').map((c) => c.name) };
    n.children.forEach((c) => walk(c, n.name));
  };
  walk(root, null);
  return parts;
}
const boxOf = (pts) => pts.reduce((b, [x, y]) => [Math.min(b[0], x), Math.min(b[1], y), Math.max(b[2], x), Math.max(b[3], y)], [Infinity, Infinity, -Infinity, -Infinity]);
const centreOf = (pts) => { const b = boxOf(pts); return [(b[0] + b[2]) / 2, (b[1] + b[3]) / 2]; };

// An arm: shoulder S, elbow E (the forearm's pivot), hand tip H (the forearm's
// point farthest from the elbow), at rest.
function armOf(geo, arm, fore) {
  const A = geo[arm], F = geo[fore];
  if (!A || !F || F.parent !== arm || !F.points.length) return null;
  const S = A.pivot, E = F.pivot;
  const H = F.points.reduce((b, p) => (dist(p, E) > dist(b, E) ? p : b), E);
  const a = dist(S, E), b = dist(E, H);
  if (a < 1e-6 || b < 1e-6) return null;
  return { S, E, H, a, b, restA: angleOf(S, E), restF: angleOf(E, H), parent: A.parent };
}

// The head: the centre and size of its own drawing; the mouth if a part under it is one.
// ahead: which way a side view faces (1 right, -1 left, 0 the camera).
function headOf(geo, head, ahead = 0) {
  const h = geo[head];
  if (!h || !h.points.length) return null;
  const b = boxOf(h.points);
  const mouth = h.kids.map((k) => geo[k]).find((k) => k && /^m([A-Z]|outh)|mouth|lips/i.test(k.name) && k.points.length);
  const centre = [(b[0] + b[2]) / 2, (b[1] + b[3]) / 2];
  return { centre, width: b[2] - b[0], mouth: mouth ? centreOf(mouth.points) : [centre[0] + ahead * (b[2] - b[0]) * 0.35, centre[1] + (b[3] - b[1]) * 0.25] };
}

// Two bones from S to reach T: [upper angle, forearm angle], the elbow on the
// side nearer `was` (the upper arm's angle now).
function solve(S, T, a, b, was) {
  const d = Math.max(Math.abs(a - b) + 1e-6, Math.min(a + b - 1e-6, dist(S, T)));
  const th = angleOf(S, T);
  const al = deg(Math.acos(Math.max(-1, Math.min(1, (a * a + d * d - b * b) / (2 * a * d)))));
  const pick = [th + al, th - al].sort((x, y) => Math.abs(wrap(x - was)) - Math.abs(wrap(y - was)))[0];
  const E = [S[0] + a * Math.cos(rad(pick)), S[1] + a * Math.sin(rad(pick))];
  const k = d / (dist(S, T) || 1);
  return [pick, angleOf(E, [S[0] + (T[0] - S[0]) * k, S[1] + (T[1] - S[1]) * k])];
}

// 2D transforms [a, b, c, d, e, f]: x' = a x + c y + e, y' = b x + d y + f.
const mul = (m, n) => [m[0] * n[0] + m[2] * n[1], m[1] * n[0] + m[3] * n[1], m[0] * n[2] + m[2] * n[3], m[1] * n[2] + m[3] * n[3], m[0] * n[4] + m[2] * n[5] + m[4], m[1] * n[4] + m[3] * n[5] + m[5]];
const app = (m, p) => [m[0] * p[0] + m[2] * p[1] + m[4], m[1] * p[0] + m[3] * p[1] + m[5]];
const inv = (m) => { const det = m[0] * m[3] - m[1] * m[2] || 1e-9; return [m[3] / det, -m[1] / det, -m[2] / det, m[0] / det, (m[2] * m[5] - m[3] * m[4]) / det, (m[1] * m[4] - m[0] * m[5]) / det]; };
const ID = [1, 0, 0, 1, 0, 0];

// ---- the touches -------------------------------------------------------------
// keys: retarget's {part: {rot: [...]}} (changed in place). take: the take
// (frames with picture points i and world points w, fps, width, height).
// span: [from, to] seconds of the take. frames: the state's length at 60 fps.
// roles: mocap.mapParts' {part: {role, side}}. root: the view's rig node.
// -> {notes, contacts: {touch: share of the time}}
function reach(keys, { take, span, frames, roles, root, every = 2, side = false, facing = 'right' }) {
  const notes = [];
  const contacts = {};
  if (!take || !take.frames || !take.frames.length) return { notes, contacts };
  const L = require('./posetake').LM;
  const geo = geometry(root);
  const role = (r, s = '') => Object.keys(roles).find((p) => roles[p].role === r && (roles[p].side || '') === s && geo[p]);
  const arms = ['L', 'R'].map((s) => {
    const arm = role('arm', s), fore = role('forearm', s);
    const g = arm && fore ? armOf(geo, arm, fore) : null;
    return g ? { s, arm, fore, g, wrist: s === 'L' ? L.wristL : L.wristR, index: s === 'L' ? L.indexL : L.indexR } : null;
  }).filter(Boolean);
  if (!arms.length) return { notes, contacts };
  const headPart = role('head');
  const head = headPart ? headOf(geo, headPart, side ? (facing === 'left' ? -1 : 1) : 0) : null;
  const thigh = { L: role('thigh', 'L'), R: role('thigh', 'R') }, shin = { L: role('shin', 'L'), R: role('shin', 'R') };
  const armPart = { L: role('arm', 'L'), R: role('arm', 'R') };
  const aspect = (take.width || 16) / (take.height || 9);
  const fps = take.fps || 30;
  const at = (t) => take.frames[Math.max(0, Math.min(take.frames.length - 1, Math.round((span[0] + t * (span[1] - span[0])) * fps)))];
  const within = (p) => p[0] > -0.02 && p[0] < 1.02 && p[1] > -0.02 && p[1] < 1.02; // out of the picture it's only a guess
  const seen = (f, k) => f && f.i && f.i[k] && within(f.i[k]) && (!f.w || !f.w[k] || f.w[k][3] >= 0.5);
  // Side views: filmed in profile (shoulders in line with the camera) or not, and which way the person faces.
  const profile = side && take.facing != null && take.facing < 0.6;
  const ahead = facing === 'left' ? -1 : 1;
  let flip = -1; // mirrored: the front view
  if (profile) {
    const d = take.frames.map((f) => { const e = [L.earL, L.earR].filter((k) => seen(f, k)); return seen(f, L.nose) && e.length ? f.i[L.nose][0] - e.reduce((n, k) => n + f.i[k][0], 0) / e.length : null; }).filter((v) => v != null).sort((a, b) => a - b);
    flip = (d.length && d[d.length >> 1] < 0 ? -1 : 1) * ahead;
  }
  const pic = (f, k) => (seen(f, k) ? [flip * f.i[k][0] * aspect, f.i[k][1]] : null);
  // Face on, onto a side view: the same point seen from the side (depth, up), in metres.
  const deep = side && !profile ? (f, k) => (seen(f, k) && f.w && f.w[k] ? [-f.w[k][2] * ahead, f.w[k][1]] : null) : null;
  const both = (a, b) => (a && b ? mid(a, b) : side ? a || b : null); // in profile one side hides the other
  const val = (part, c, t) => { const v = (keys[part] || {})[c]; return v === undefined ? 0 : PR.valueAt(v, t, c); };

  // Each part's place at time t (rotation about its pivot, then its x and y).
  const world = (part, t, memo) => {
    if (!part || !geo[part]) return ID;
    if (memo[part]) return memo[part];
    const p = geo[part].pivot, r = rad(val(part, 'rot', t)), c = Math.cos(r), s = Math.sin(r);
    const local = [c, s, -s, c, p[0] - c * p[0] + s * p[1] + val(part, 'x', t), p[1] - s * p[0] - c * p[1] + val(part, 'y', t)];
    return (memo[part] = mul(world(geo[part].parent, t, memo), local));
  };
  // The character's torso: shoulders (the arms' pivots) to hips (the thighs'), its length the body's size.
  const restShoulders = mid(arms[0].g.S, arms[arms.length - 1].g.S);
  const restHips = thigh.L && thigh.R ? mid(geo[thigh.L].pivot, geo[thigh.R].pivot) : thigh.L || thigh.R ? geo[thigh.L || thigh.R].pivot : null;
  const charTorso = restHips ? dist(restShoulders, restHips) : head ? head.width * 1.5 : 1;
  const chestOwner = arms[0].g.parent;

  const n = Math.max(2, Math.round(frames / every));
  const grid = Array.from({ length: n + 1 }, (_, k) => k / n);
  const result = Object.fromEntries(arms.flatMap((m) => [[m.arm, []], [m.fore, []]]));
  const count = {};
  let touched = false;
  for (const t of grid) {
    const f = at(t), memo = {};
    const W = (part, p) => app(world(part, t, memo), p);
    // The person, mirrored like the view.
    const look = (P) => {
    const eL = P(L.earL), eR = P(L.earR), sL = P(L.shoulderL), sR = P(L.shoulderR), hL = P(L.hipL), hR = P(L.hipR);
    const ear = both(eL, eR), nose = P(L.nose);
    // The head's size: ear to ear, or from the side, nose to ear.
    const ears = eL && eR && !side ? dist(eL, eR) : side && ear && nose ? Math.max(eL && eR ? dist(eL, eR) : 0, dist(ear, nose) * 1.3) : null;
    const shoulders = both(sL, sR), hips = both(hL, hR);
    const torso = shoulders && hips ? dist(shoulders, hips) : sL && sR && !side ? dist(sL, sR) * 1.35 : null;
    // Landmarks: [touch, the person's point, their size, the character's point, its size, the only hand that uses it].
    const marks = [];
    if (head && ears && ears > 1e-6) {
      marks.push(['head', ear, ears, W(headPart, head.centre), head.width]);
      const m9 = P(9), m10 = P(10);
      if (both(m9, m10)) marks.push(['face', both(m9, m10), ears, W(headPart, head.mouth), head.width]);
    }
    if (torso && shoulders) {
      const hipsP = hips || [shoulders[0], shoulders[1] + torso];
      const chestC = W(chestOwner, restHips ? lerp(restShoulders, restHips, 0.3) : [restShoulders[0], restShoulders[1] + charTorso * 0.3]);
      marks.push(['chest', lerp(shoulders, hipsP, 0.3), torso, chestC, charTorso]);
      for (const s of ['L', 'R']) {
        const hp = s === 'L' ? hL : hR, kp = P(s === 'L' ? L.kneeL : L.kneeR), sp = s === 'L' ? sL : sR;
        if (hp && thigh[s]) marks.push(['hip', hp, torso, W(thigh[s], geo[thigh[s]].pivot), charTorso]);
        if (kp && shin[s]) marks.push(['knee', kp, torso, W(shin[s], geo[shin[s]].pivot), charTorso]);
        if (sp && armPart[s]) marks.push(['shoulder', sp, torso, W(armPart[s], geo[armPart[s]].pivot), charTorso, s === 'L' ? 'R' : 'L']); // the other hand's
      }
    }
    return { marks, torso };
    };
    const P = (k) => pic(f, k);
    const { marks, torso } = look(P);
    // (matching landmarks, measured from the side)
    const from = deep ? look((k) => deep(f, k)).marks : null;
    // Each hand: its arm now, and where the touches put it.
    const now = {};
    for (const m of arms) {
      const parentM = world(m.g.parent, t, memo);
      const x = { rA: val(m.arm, 'rot', t), rF: val(m.fore, 'rot', t), parentM, hand: W(m.fore, m.g.H), target: null, w: 0, kind: null };
      const w0 = P(m.wrist), ix = P(m.index);
      const hp = w0 && ix ? lerp(w0, ix, 0.5) : w0;
      if (hp) {
        let sw = 0, acc = [0, 0];
        const d0 = deep && deep(f, m.wrist), d1 = deep && deep(f, m.index), dh = d0 && d1 ? lerp(d0, d1, 0.5) : d0;
        for (const [n0, [kind, pp, ps, cp, cs, only]] of marks.entries()) {
          if (only && only !== m.s) continue;
          let o = [(hp[0] - pp[0]) / ps, (hp[1] - pp[1]) / ps];
          const w = fade(Math.hypot(o[0], o[1]), ...TOUCH[kind]);
          if (w <= 0) continue;
          if (deep) {
            const q = from.length === marks.length ? from[n0] : null;
            if (!q || !dh) continue;
            // A touch is no farther off than it can be: the depth guess is kept within the touch.
            const lim = TOUCH[kind][1];
            o = [Math.max(-lim, Math.min(lim, (dh[0] - q[1][0]) / q[2])), o[1]];
          }
          acc = [acc[0] + (cp[0] + o[0] * cs) * w * w, acc[1] + (cp[1] + o[1] * cs) * w * w]; sw += w * w;
          if (w > x.w) { x.w = w; x.kind = kind; }
        }
        if (sw > 0) x.target = [acc[0] / sw, acc[1] / sw];
      }
      now[m.s] = x;
    }
    // Hands together: both to the middle of where each was going.
    if (now.L && now.R && torso) {
      const a = P(L.wristL), b = P(L.wristR);
      const w = a && b ? fade(dist(a, b) / torso, ...TOUCH.hands) : 0;
      if (w > 0) {
        const goal = (x) => (x.target && x.w > 0.5 ? x.target : x.hand);
        const c = mid(goal(now.L), goal(now.R));
        for (const s of ['L', 'R']) if (w >= now[s].w) { now[s].target = c; now[s].w = w; now[s].kind = 'hands'; }
      }
    }
    const kinds = new Set(arms.filter((m) => now[m.s].w > 0.5).map((m) => now[m.s].kind));
    for (const k of kinds) count[k] = (count[k] || 0) + 1;
    for (const m of arms) {
      const x = now[m.s];
      let rA = x.rA, rF = x.rF;
      if (x.w > 0.01 && x.target) {
        touched = true;
        // Solved in the arm's parent's frame (the rest frame its angles are in).
        const T = app(inv(x.parentM), x.target);
        const S = [m.g.S[0] + val(m.arm, 'x', t), m.g.S[1] + val(m.arm, 'y', t)];
        const upper = m.g.restA + x.rA, fore = m.g.restF + x.rA + x.rF;
        const [u, v] = solve(S, T, m.g.a, m.g.b, upper);
        const nu = upper + wrap(u - upper) * x.w, nf = fore + wrap(v - fore) * x.w;
        rA = x.rA + wrap(nu - upper);
        rF = x.rF + wrap((nf - nu) - (fore - upper));
      }
      result[m.arm].push({ t: +t.toFixed(4), v: +rA.toFixed(2), ease: 'linear' });
      result[m.fore].push({ t: +t.toFixed(4), v: +rF.toFixed(2), ease: 'linear' });
    }
  }
  if (!touched) return { notes, contacts };
  for (const [part, ks] of Object.entries(result)) (keys[part] = keys[part] || {}).rot = ks;
  for (const [k, c] of Object.entries(count)) contacts[k] = +(c / grid.length).toFixed(2);
  const said = Object.entries(contacts).filter(([, v]) => v >= 0.02).sort((a, b) => b[1] - a[1]).map(([k, v]) => `${SAY[k]} ${Math.round(v * 100)}% of the time`);
  if (said.length) notes.push(`touches: ${said.join(', ')}; the character's hands go to the same spots of its body (--no-reach copies the angles only)`);
  return { notes, contacts };
}

module.exports = { reach, geometry, armOf, headOf, solve, mul, app, inv, ID, TOUCH, SAY };
