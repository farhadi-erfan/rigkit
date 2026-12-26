// Planted feet: while a captured person's foot stood still, the character's
// stays put too. Copied leg angles alone let it drift and float, since the
// character's legs are other lengths and the tracking shakes.
//
// A foot is planted where its ankle is near its lowest and hardly moves (in
// leg lengths a second), for at least MIN seconds. There the leg (thigh and
// shin) is bent to hold the ankle at one spot, and the foot part keeps its
// angle to the ground, blended in and out. A side view plays in place, its
// ground moving back by the state's travel: the foot moves back with it.
'use strict';
const PR = require('../../editor/props');
const R = require('./reach');

const SPEED = 0.45, HEIGHT = 0.12, MIN = 0.15, GAP = 0.08, BLEND = 0.1;
const wrap = (d) => ((d + 180) % 360 + 360) % 360 - 180;
const rad = (d) => (d * Math.PI) / 180;

// Which frames each foot is planted in: positions of the ankle and the thigh's
// top per frame (y up). -> [[from, to] seconds, ...]
function contacts(ankle, legLen, fps) {
  const n = ankle.length;
  if (n < 3 || !(legLen > 0)) return [];
  const ys = ankle.map((p) => p[1]).sort((a, b) => a - b), floor = ys[Math.floor(n * 0.1)];
  const r = Math.max(1, Math.round(fps * 0.05));
  const on = ankle.map((p, i) => {
    const a = ankle[Math.max(0, i - r)], b = ankle[Math.min(n - 1, i + r)], dt = (Math.min(n - 1, i + r) - Math.max(0, i - r)) / fps;
    return Math.hypot(b[0] - a[0], b[1] - a[1]) / dt / legLen < SPEED && p[1] - floor < HEIGHT * legLen;
  });
  const runs = [];
  for (let i = 0; i < n; i++) if (on[i]) { let k = i; while (k + 1 < n && on[k + 1]) k++; const last = runs[runs.length - 1]; if (last && (i - last[1]) / fps <= GAP) last[1] = k; else runs.push([i, k]); i = k; }
  return runs.filter(([a, b]) => (b - a) / fps >= MIN).map(([a, b]) => [a / fps, b / fps]);
}

// keys: retarget's keys (changed in place). legs: {L, R} each [thigh joint, knee
// joint, ankle joint] in the take. span: seconds. frames: the state's length at
// 60 fps. travel: how far the ground moves back over the state (a side view), dir its way.
// -> {notes, planted: {L: share, R: share}}
function plant(keys, { positions, fps, legs, span, frames, roles, root, loop = false, travel = 0, dir = 1, every = 2 }) {
  const notes = [], planted = {};
  const geo = R.geometry(root);
  const role = (r, s) => Object.keys(roles).find((p) => roles[p].role === r && roles[p].side === s && geo[p]);
  const val = (part, c, t) => { const v = (keys[part] || {})[c]; return v === undefined ? 0 : PR.valueAt(v, t, c); };
  const world = (part, t, memo) => {
    if (!part || !geo[part]) return R.ID;
    if (memo[part]) return memo[part];
    const p = geo[part].pivot, a = rad(val(part, 'rot', t)), c = Math.cos(a), s = Math.sin(a);
    return (memo[part] = R.mul(world(geo[part].parent, t, memo), [c, s, -s, c, p[0] - c * p[0] + s * p[1] + val(part, 'x', t), p[1] - s * p[0] - c * p[1] + val(part, 'y', t)]));
  };
  const secs = span[1] - span[0];
  const n = Math.max(2, Math.round(frames / every)), grid = Array.from({ length: n + 1 }, (_, k) => k / n);
  const plans = [];
  const edits = {};
  for (const s of ['L', 'R']) {
    const thigh = role('thigh', s), shin = role('shin', s), foot = role('foot', s);
    if (!legs[s] || !thigh || !shin) continue;
    const g = R.armOf(geo, thigh, shin);
    if (!g) continue;
    // The ankle: the foot part's pivot, else the shin's far end.
    if (foot && geo[foot].parent === shin) {
      g.H = geo[foot].pivot; g.b = Math.hypot(g.H[0] - g.E[0], g.H[1] - g.E[1]);
      if (g.b < 1e-6) continue;
      g.restF = (Math.atan2(g.H[1] - g.E[1], g.H[0] - g.E[0]) * 180) / Math.PI;
    }
    const [jt, jk, ja] = legs[s];
    const lens = positions.map((p) => Math.hypot(p[jk][0] - p[jt][0], p[jk][1] - p[jt][1]) + Math.hypot(p[ja][0] - p[jk][0], p[ja][1] - p[jk][1])).sort((a, b) => a - b);
    const runs = contacts(positions.map((p) => p[ja]), lens[Math.floor(lens.length * 0.8)], fps)
      .map(([a, b]) => [(a - span[0]) / secs, (b - span[0]) / secs]).filter(([a, b]) => b > 0 && a < 1);
    if (!runs.length) continue;
    const slide = (t) => -dir * travel * t; // where the ground has gone by t
    const ankleAt = (t) => R.app(world(shin, t, {}), g.H);
    const footTurn = (t) => { let q = foot, a = 0; while (q && geo[q]) { a += val(q, 'rot', t); q = geo[q].parent; } return a; };
    // Each contact's spot on the ground: the middle of where the ankle was.
    const spots = runs.map(([a, b]) => {
      const ts = grid.filter((t) => t >= a && t <= b);
      if (!ts.length) return null;
      const med = (v) => v.slice().sort((x, y) => x - y)[v.length >> 1];
      const ps = ts.map((t) => ankleAt(t));
      return { x: med(ps.map((p, i) => p[0] - slide(ts[i]))), y: med(ps.map((p) => p[1])), turn: foot ? med(ts.map(footTurn)) : 0 };
    });
    const bl = BLEND / secs;
    // A contact running into the take's end holds to the end; a loop fades it there, so it closes.
    const weight = (t, [a, b]) => {
      const u = Math.min(!loop && a <= 0 ? 1 : (t - Math.max(a, loop ? 0 : -1)) / bl, !loop && b >= 1 - 1e-6 ? 1 : (Math.min(b, loop ? 1 : 2) - t) / bl);
      const x = Math.max(0, Math.min(1, u)); return x * x * (3 - 2 * x);
    };
    const hold = (t) => { let w = 0, spot = null; runs.forEach((r, i) => { const x = spots[i] ? weight(t, r) : 0; if (x > w) { w = x; spot = spots[i]; } }); return [w, spot]; };
    plans.push({ s, thigh, shin, foot, g, slide, footTurn, hold });
  }
  // Hips too high for a standing leg to reach the ground (the character's legs
  // are shorter, or were straight already): they come down just enough.
  const hips = Object.keys(roles).find((p) => roles[p].role === 'hips' && geo[p]);
  if (hips && plans.length) {
    const drops = grid.map((t) => Math.max(0, ...plans.map(({ thigh, g, slide, hold }) => {
      const [w, spot] = hold(t);
      if (!w) return 0;
      const S = R.app(world(thigh, t, {}), geo[thigh].pivot), L = (g.a + g.b) * 0.998, dx = spot.x + slide(t) - S[0];
      return Math.abs(dx) >= L ? 0 : Math.max(0, spot.y - S[1] - Math.sqrt(L * L - dx * dx)) * w;
    })));
    if (Math.max(...drops) > 0.05) {
      const ys = grid.map((t, i) => ({ t: +t.toFixed(4), v: +(val(hips, 'y', t) + drops[i]).toFixed(2), ease: 'linear' }));
      (keys[hips] = keys[hips] || {}).y = ys;
    }
  }
  for (const { s, thigh, shin, foot, g, slide, footTurn, hold } of plans) {
    const out = { [thigh]: [], [shin]: [], ...(foot ? { [foot]: [] } : {}) };
    let held = 0;
    for (const t of grid) {
      const [w, spot] = hold(t);
      let rA = val(thigh, 'rot', t), rF = val(shin, 'rot', t), rT = foot ? val(foot, 'rot', t) : 0;
      if (w > 0) {
        held += w > 0.5;
        const T = R.app(R.inv(world(geo[thigh].parent, t, {})), [spot.x + slide(t), spot.y]);
        const S = [g.S[0] + val(thigh, 'x', t), g.S[1] + val(thigh, 'y', t)];
        const upper = g.restA + rA, fore = g.restF + rA + rF;
        const was = footTurn(t);
        const [u, v] = R.solve(S, T, g.a, g.b, upper);
        const nu = upper + wrap(u - upper) * w, nf = fore + wrap(v - fore) * w;
        const dA = wrap(nu - upper), dF = wrap((nf - nu) - (fore - upper));
        rA += dA; rF += dF;
        if (foot) rT += -(dA + dF) + wrap(spot.turn - was) * w;
      }
      const k = (v) => ({ t: +t.toFixed(4), v: +v.toFixed(2), ease: 'linear' });
      out[thigh].push(k(rA)); out[shin].push(k(rF)); if (foot) out[foot].push(k(rT));
    }
    planted[s] = +(held / grid.length).toFixed(2);
    Object.assign(edits, out);
  }
  for (const [part, ks] of Object.entries(edits)) (keys[part] = keys[part] || {}).rot = ks;
  const got = Object.entries(planted).filter(([, v]) => v >= 0.02);
  if (got.length) notes.push(`planted feet: ${got.map(([s, v]) => `the ${s === 'L' ? 'left' : 'right'} ${Math.round(v * 100)}% of the time`).join(', ')}; held in place there (--no-plant copies the angles only)`);
  return { notes, planted };
}

module.exports = { plant, contacts };
