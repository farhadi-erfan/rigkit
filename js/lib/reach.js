// Reaching: where a captured person touched their head, or brought their hands
// together, the character's hands go there too. Copying limb angles alone
// misses it when the character is built differently (short arms, a big head):
// the angles are right and the hand still lands at the chin. So near a contact
// each arm is bent (two bones: upper arm and forearm) to put its hand on the
// same spot of the character's head, or onto the other hand, blended in and out
// with how close the person's hand was.
//
// Front views only (the picture is the front view; its depth is a guess).
// The front view is drawn like a mirror: the person's left drives the L parts,
// on screen left, so picture x is flipped.
'use strict';
const PR = require('../../editor/props');

const deg = (r) => (r * 180) / Math.PI;
const rad = (d) => (d * Math.PI) / 180;
const wrap = (d) => ((d + 180) % 360 + 360) % 360 - 180;
const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
const dir = (d) => [Math.cos(rad(d)), Math.sin(rad(d))];
const angleOf = (from, to) => deg(Math.atan2(to[1] - from[1], to[0] - from[0]));
const smooth = (x) => x * x * (3 - 2 * x);
const fade = (v, full, none) => (v <= full ? 1 : v >= none ? 0 : smooth((none - v) / (none - full)));

// A shape's outline points (rig units, at rest).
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

// The view's geometry the reach needs: each part's pivot, own outline points, parent.
function geometry(root) {
  const parts = {};
  const walk = (n, parent) => {
    if (n.kind !== 'part') return;
    parts[n.name] = { pivot: n.pivot, parent, points: n.children.filter((c) => c.kind !== 'part' && !c.maskName).flatMap(pointsOf) };
    n.children.forEach((c) => walk(c, n.name));
  };
  walk(root, null);
  return parts;
}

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

// The head: its pivot, the centre and width of its own drawing.
function headOf(geo, head) {
  const h = geo[head];
  if (!h || !h.points.length) return null;
  const xs = h.points.map((p) => p[0]), ys = h.points.map((p) => p[1]);
  const box = [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
  return { pivot: h.pivot, centre: [(box[0] + box[2]) / 2, (box[1] + box[3]) / 2], width: box[2] - box[0], parent: h.parent };
}

// Two bones from S to reach T: [upper angle, forearm angle], the elbow on the
// side nearer `was` (the upper arm's angle now).
function solve(S, T, a, b, was) {
  const d = Math.max(Math.abs(a - b) + 1e-6, Math.min(a + b - 1e-6, dist(S, T)));
  const th = angleOf(S, T);
  const al = deg(Math.acos(Math.max(-1, Math.min(1, (a * a + d * d - b * b) / (2 * a * d)))));
  const pick = [th + al, th - al].sort((x, y) => Math.abs(wrap(x - was)) - Math.abs(wrap(y - was)))[0];
  const E = [S[0] + a * Math.cos(rad(pick)), S[1] + a * Math.sin(rad(pick))];
  const reachT = [S[0] + (T[0] - S[0]) * (d / (dist(S, T) || 1)), S[1] + (T[1] - S[1]) * (d / (dist(S, T) || 1))];
  return [pick, angleOf(E, reachT)];
}

// keys: retarget's {part: {rot: [...]}} (changed in place). take: the take
// (frames with picture points i, fps, width, height). span: [from, to] seconds
// of the take. frames: the state's length at 60 fps. map: part -> joint names
// (retarget's). root: the view's rig node. -> {notes, contacts: {head, hands}}
function reach(keys, { take, span, frames, map, root, every = 2 }) {
  const notes = [];
  const out = { head: 0, hands: 0 };
  if (!take || !take.frames || !take.frames.length) return { notes, contacts: out };
  const L = require('./posetake').LM;
  const geo = geometry(root);
  const partOf = (joint) => Object.keys(map).find((p) => map[p] === joint);
  const side = (s) => {
    const arm = partOf(`${s}Arm`), fore = partOf(`${s}ForeArm`);
    const g = arm && fore ? armOf(geo, arm, fore) : null;
    return g ? { s, arm, fore, g, wrist: s === 'Left' ? L.wristL : L.wristR } : null;
  };
  const arms = [side('Left'), side('Right')].filter(Boolean);
  if (!arms.length) return { notes, contacts: out };
  const headPart = partOf('Head');
  const head = headPart ? headOf(geo, headPart) : null;
  const aspect = (take.width || 16) / (take.height || 9);
  const fps = take.fps || 30;
  const at = (t) => take.frames[Math.max(0, Math.min(take.frames.length - 1, Math.round((span[0] + t * (span[1] - span[0])) * fps)))];
  const pic = (f, k) => (f && f.i && f.i[k] ? [-f.i[k][0] * aspect, f.i[k][1]] : null); // mirrored: the front view
  const val = (part, c, t) => { const v = (keys[part] || {})[c]; return v === undefined ? 0 : PR.valueAt(v, t, c); };
  // A point of a part's frame (rest coordinates) after the parts above it turn:
  // only the arms' common parent and the head matter here, both under it.
  const turnAbout = (p, pivot, r) => { const c = Math.cos(rad(r)), s = Math.sin(rad(r)); const x = p[0] - pivot[0], y = p[1] - pivot[1]; return [pivot[0] + c * x - s * y, pivot[1] + s * x + c * y]; };

  const n = Math.max(2, Math.round(frames / every));
  const grid = Array.from({ length: n + 1 }, (_, k) => k / n);
  const result = Object.fromEntries(arms.flatMap((m) => [[m.arm, []], [m.fore, []]]));
  let touched = false;
  for (const t of grid) {
    const f = at(t);
    // The person: head centre and width (ears), shoulders, wrists.
    const eL = pic(f, L.earL), eR = pic(f, L.earR), sL = pic(f, L.shoulderL), sR = pic(f, L.shoulderR);
    const pw = eL && eR ? dist(eL, eR) : null;
    const pc = eL && eR ? [(eL[0] + eR[0]) / 2, (eL[1] + eR[1]) / 2] : null;
    const shoulders = sL && sR ? dist(sL, sR) : null;
    const now = {};
    for (const m of arms) {
      const rA = val(m.arm, 'rot', t), rF = val(m.fore, 'rot', t);
      const upper = m.g.restA + rA, fore = m.g.restF + rA + rF;
      const E = [m.g.S[0] + m.g.a * dir(upper)[0], m.g.S[1] + m.g.a * dir(upper)[1]];
      now[m.s] = { upper, fore, hand: [E[0] + m.g.b * dir(fore)[0], E[1] + m.g.b * dir(fore)[1]], rA, rF, target: null, w: 0 };
    }
    // Hand to head: the same spot of the character's head, in head widths from its centre.
    if (head && pw && pw > 1e-6) {
      const hc = turnAbout(head.centre, head.pivot, val(headPart, 'rot', t));
      for (const m of arms) {
        const hp = pic(f, m.wrist);
        if (!hp) continue;
        const o = [(hp[0] - pc[0]) / pw, (hp[1] - pc[1]) / pw];
        const w = fade(Math.hypot(o[0], o[1]), 0.9, 1.5);
        if (w > now[m.s].w) { now[m.s].w = w; now[m.s].target = [hc[0] + o[0] * head.width, hc[1] + o[1] * head.width]; now[m.s].kind = 'head'; }
      }
    }
    // Hands together: both to the middle of the two hands.
    if (arms.length === 2 && shoulders) {
      const a = pic(f, L.wristL), b = pic(f, L.wristR);
      if (a && b) {
        const w = fade(dist(a, b) / shoulders, 0.35, 0.65);
        if (w > 0) {
          const mid = [(now.Left.hand[0] + now.Right.hand[0]) / 2, (now.Left.hand[1] + now.Right.hand[1]) / 2];
          for (const s of ['Left', 'Right']) if (w > now[s].w) { now[s].w = w; now[s].target = mid; now[s].kind = 'hands'; }
        }
      }
    }
    const kinds = new Set(arms.filter((m) => now[m.s].w > 0.5).map((m) => now[m.s].kind));
    for (const k of kinds) out[k] += 1 / (n + 1);
    for (const m of arms) {
      const x = now[m.s];
      let rA = x.rA, rF = x.rF;
      if (x.w > 0.01 && x.target) {
        touched = true;
        const [u, v] = solve(m.g.S, x.target, m.g.a, m.g.b, x.upper);
        const upper = x.upper + wrap(u - x.upper) * x.w;
        const fore = x.fore + wrap(v - x.fore) * x.w;
        rA = x.rA + wrap(upper - m.g.restA - x.rA);
        rF = x.rF + wrap(fore - m.g.restF - (upper - m.g.restA) - x.rF);
      }
      result[m.arm].push({ t: +t.toFixed(4), v: +rA.toFixed(2), ease: 'linear' });
      result[m.fore].push({ t: +t.toFixed(4), v: +rF.toFixed(2), ease: 'linear' });
    }
  }
  if (!touched) return { notes, contacts: out };
  for (const [part, ks] of Object.entries(result)) (keys[part] = keys[part] || {}).rot = ks;
  const said = [];
  if (out.head) said.push(`a hand on the head ${Math.round(out.head * 100)}% of the time`);
  if (out.hands) said.push(`hands together ${Math.round(out.hands * 100)}% of the time`);
  notes.push(`reaching: ${said.join(', ')}; the character's hands are bent to the same spots (--no-reach copies the angles only)`);
  return { notes, contacts: out };
}

module.exports = { reach, geometry, armOf, headOf, solve };
