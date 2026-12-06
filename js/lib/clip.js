// Timing from a reference clip: frames out of a video (ffmpeg), a point
// tracked through them, its motion split into moves, and each move fitted to
// rigkit's named easings, with overshoot and spring detection. The result is
// a timing table (timing.js's rows) and, on request, keys for a state.
//
//   rigkit anim <char> from-clip <video> --point x,y [--pivot x,y] [--channel rot|x|y]
//        [--fps 30] [--from 1.2 --to 3.5] [--json]
//        [--apply --state S --part P [--scale K] [--base V]]
//
// --point is in the video's own pixels (or fractions: 0.5,0.4). With --pivot
// the signal is the angle (degrees, clockwise) of the point about the pivot,
// for a rotation; else the point's x or y displacement in video pixels (--scale
// turns those into rig units). Tracking, splitting and fitting run on plain
// arrays, so they don't need ffmpeg (tests feed them frames directly).
'use strict';
const { spawnSync } = require('child_process');

const EASES = { inout: [0.42, 0, 0.58, 1], in: [0.42, 0, 1, 1], out: [0, 0, 0.58, 1] };
function bezier([x1, y1, x2, y2], x) {
  const f = (t, a, b) => 3 * a * t * (1 - t) ** 2 + 3 * b * t * t * (1 - t) + t ** 3;
  let lo = 0, hi = 1, t = x;
  for (let i = 0; i < 40; i++) { const v = f(t, x1, x2) - x; if (Math.abs(v) < 1e-6) break; if (v > 0) hi = t; else lo = t; t = (lo + hi) / 2; }
  return f(t, y1, y2);
}
const curve = (name, u) => (name === 'linear' ? u : bezier(EASES[name], u));

// ---- frames -----------------------------------------------------------------
function probe(file) {
  const r = spawnSync('ffprobe', ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=width,height,r_frame_rate:format=duration', '-of', 'json', file], { encoding: 'utf8' });
  if (r.error) throw new Error('reading a clip needs ffmpeg (ffprobe) on the PATH');
  if (r.status !== 0) throw new Error(`ffprobe couldn't read ${file}: ${(r.stderr || '').trim().slice(-200)}`);
  const j = JSON.parse(r.stdout), s = j.streams[0];
  const [a, b] = String(s.r_frame_rate || '30/1').split('/').map(Number);
  return { width: s.width, height: s.height, fps: b ? a / b : a, duration: +((j.format || {}).duration || 0) };
}
// Greyscale frames at `fps`, `width` pixels wide. -> {frames: [Uint8Array], w, h, fps, k (video px per frame px)}
function extract(file, { fps = 30, width = 320, from, to } = {}) {
  const info = probe(file);
  const w = Math.min(width, info.width), h = Math.max(2, Math.round((info.height * w) / info.width / 2) * 2);
  const args = ['-v', 'error', ...(from != null ? ['-ss', String(from)] : []), ...(to != null ? ['-to', String(to)] : []), '-i', file, '-vf', `fps=${fps},scale=${w}:${h},format=gray`, '-f', 'rawvideo', 'pipe:1'];
  const r = spawnSync('ffmpeg', args, { maxBuffer: 2e9 });
  if (r.error) throw new Error('reading a clip needs ffmpeg on the PATH');
  if (r.status !== 0) throw new Error(`ffmpeg failed: ${String(r.stderr || '').trim().slice(-300)}`);
  const n = Math.floor(r.stdout.length / (w * h));
  const frames = [];
  for (let i = 0; i < n; i++) frames.push(new Uint8Array(r.stdout.buffer, r.stdout.byteOffset + i * w * h, w * h));
  return { frames, w, h, fps, k: info.width / w, info };
}

// ---- tracking ------------------------------------------------------------------
// The point through the frames by patch matching (sum of absolute differences
// against the first frame's patch and the previous frame's, so it neither
// drifts nor loses a changing shape), refined to sub-pixel. -> [{x, y, err}]
function track(frames, w, h, x0, y0, { radius = 7, search = 24 } = {}) {
  const at = (f, x, y) => f[Math.min(h - 1, Math.max(0, y)) * w + Math.min(w - 1, Math.max(0, x))];
  const patch = (f, cx, cy) => { const p = new Float32Array((2 * radius + 1) ** 2); let k = 0; for (let dy = -radius; dy <= radius; dy++) for (let dx = -radius; dx <= radius; dx++) p[k++] = at(f, cx + dx, cy + dy); return p; };
  const first = patch(frames[0], Math.round(x0), Math.round(y0));
  let prev = first, x = x0, y = y0;
  const out = [{ x, y, err: 0 }];
  for (let i = 1; i < frames.length; i++) {
    const f = frames[i];
    const cost = (cx, cy) => { let s = 0, k = 0; for (let dy = -radius; dy <= radius; dy++) for (let dx = -radius; dx <= radius; dx++) { const v = at(f, cx + dx, cy + dy); s += Math.abs(v - first[k]) + Math.abs(v - prev[k]); k++; } return s; };
    let best = Infinity, bx = Math.round(x), by = Math.round(y);
    const rx = Math.round(x), ry = Math.round(y);
    for (let dy = -search; dy <= search; dy++) for (let dx = -search; dx <= search; dx++) { const c = cost(rx + dx, ry + dy); if (c < best) { best = c; bx = rx + dx; by = ry + dy; } }
    // Sub-pixel: a parabola through the costs either side.
    const sub = (cm, c0, cp) => { const d = cm - 2 * c0 + cp; return d > 0 ? Math.max(-0.5, Math.min(0.5, (cm - cp) / (2 * d))) : 0; };
    x = bx + sub(cost(bx - 1, by), best, cost(bx + 1, by));
    y = by + sub(cost(bx, by - 1), best, cost(bx, by + 1));
    out.push({ x, y, err: best / first.length / 2 });
    prev = patch(f, bx, by);
  }
  return out;
}

// The tracked points as one number per frame: the angle about a pivot
// (degrees, clockwise on screen, unwrapped) or the x / y displacement.
function signal(points, { channel = 'auto', pivot = null } = {}) {
  if (pivot) {
    const a = points.map((p) => (Math.atan2(p.y - pivot[1], p.x - pivot[0]) * 180) / Math.PI);
    for (let i = 1; i < a.length; i++) { while (a[i] - a[i - 1] > 180) a[i] -= 360; while (a[i] - a[i - 1] < -180) a[i] += 360; }
    return { channel: 'rot', values: a.map((v) => v - a[0]) };
  }
  const xs = points.map((p) => p.x - points[0].x), ys = points.map((p) => p.y - points[0].y);
  const range = (v) => Math.max(...v) - Math.min(...v);
  const ch = channel === 'auto' || channel === 'rot' ? (range(xs) >= range(ys) ? 'x' : 'y') : channel;
  return { channel: ch, values: ch === 'x' ? xs : ys };
}

// ---- fitting --------------------------------------------------------------------
// Moves (between rests), each with its easing, overshoot and spring.
// -> [{start, end (frame indices), from, to, easing, rmse, overshoot?, spring?, peak?}]
function fit(values, { restFrac = 0.08, minFrames = 3 } = {}) {
  const n = values.length;
  if (n < 4) return [];
  const s = values.map((v, i) => (values[Math.max(0, i - 1)] + v + values[Math.min(n - 1, i + 1)]) / 3);
  const v = s.map((x, i) => (s[Math.min(n - 1, i + 1)] - s[Math.max(0, i - 1)]) / 2);
  const vmax = Math.max(...v.map(Math.abs));
  if (vmax < 1e-6) return [];
  const moving = v.map((x) => Math.abs(x) > restFrac * vmax);
  // Runs of motion, joined across rests of a frame or two (a spring's turning points).
  const raw = [];
  for (let i = 0; i < n; i++) {
    if (!moving[i]) continue;
    let j = i; while (j + 1 < n && moving[j + 1]) j++;
    raw.push([i, j]);
    i = j;
  }
  // Join a run into the one before when the pause is short, or when it is
  // small next to it (a spring's later swings, a settle): one move each.
  const span = ([i, j]) => s[Math.min(n - 1, j + 1)] - s[Math.max(0, i - 1)];
  const runs = [];
  for (const r of raw) {
    const last = runs[runs.length - 1];
    if (last && (r[0] - last[1] <= 3 || (r[0] - last[1] <= Math.max(6, last[1] - last[0]) && Math.abs(span(r)) < 0.5 * Math.abs(last.span)))) { last[1] = r[1]; }
    else { const x = [r[0], r[1]]; x.span = span(r); runs.push(x); }
  }
  const out = [];
  for (let ri = 0; ri < runs.length; ri++) {
    const [r0, r1] = runs[ri];
    let a = Math.max(0, r0 - 1);
    // The move ends when the value settles: within 2% of where it rests
    // (before the next move, or at the end) for 5 frames. Slow late swings
    // (a spring's) count as part of it.
    const limit = ri + 1 < runs.length ? Math.max(r1 + 1, runs[ri + 1][0] - 1) : n - 1;
    const final = values[limit];
    const tol = Math.max(1e-6, 0.02 * Math.abs(final - values[a]));
    let b = Math.min(n - 1, r1 + 1);
    while (b < limit && !values.slice(b, Math.min(limit, b + 5) + 1).every((x) => Math.abs(x - final) <= tol)) b++;
    // The smoothed speed starts a move a frame early and ends it a frame or two
    // late; frames still at rest at either end would bend the fitted easing.
    { const eps = 0.003 * Math.abs(values[b] - values[a]);
      while (b - a > minFrames && Math.abs(values[b - 1] - values[b]) <= eps) b--;
      let a2 = a; while (b - a2 > minFrames && Math.abs(values[a2 + 1] - values[a]) <= eps) a2++;
      a = a2; }
    if (b - a < minFrames) continue;
    const from = values[a], to = values[b], span = to - from;
    if (Math.abs(span) < 1e-6 && Math.abs(Math.max(...values.slice(a, b + 1)) - Math.min(...values.slice(a, b + 1))) < 1e-6) continue;
    // The furthest point past the end value, in the direction of travel: an overshoot.
    let peak = b, over = 0;
    for (let i = a; i <= b; i++) { const o = span !== 0 ? (values[i] - to) / span : 0; if (o > over) { over = o; peak = i; } }
    const seg = { start: a, end: b, from, to };
    let approachEnd = b, target = to;
    if (over > 0.03) {
      seg.overshoot = +over.toFixed(3); seg.peak = peak; approachEnd = peak; target = values[peak];
      // Turning points after the peak (alternating sides of the end value): a spring.
      const ext = [];
      for (let i = peak + 1; i < b; i++) if ((values[i] - values[i - 1]) * (values[i + 1] - values[i]) < 0 && Math.abs(values[i] - to) > 0.02 * Math.abs(span)) ext.push(i);
      if (ext.length >= 1) {
        const amps = [values[peak], ...ext.map((i) => values[i])].map((x) => Math.abs(x - to));
        const ratios = amps.slice(1).map((x, i) => x / amps[i]).filter((r) => r > 0 && r < 1);
        // Neighbouring swings are half a period apart: the log decrement (per period) is twice their log ratio.
        const delta = ratios.length ? -2 * Math.log(ratios.reduce((p, q) => p + q, 0) / ratios.length) : 0;
        seg.spring = { oscillations: ext.length + 1, damping: +(delta / Math.sqrt(4 * Math.PI * Math.PI + delta * delta)).toFixed(3), turns: ext };
      }
    }
    // The approach's shape against each named curve.
    const len = approachEnd - a, d = target - from;
    let best = null;
    for (const name of ['linear', 'in', 'out', 'inout']) {
      let e = 0;
      for (let i = a; i <= approachEnd; i++) { const u = len ? (i - a) / len : 1, p = d ? (values[i] - from) / d : 1; e += (p - curve(name, u)) ** 2; }
      const rmse = Math.sqrt(e / (len + 1));
      if (!best || rmse < best.rmse) best = { name, rmse };
    }
    seg.easing = best.name; seg.rmse = +best.rmse.toFixed(4);
    out.push(seg);
  }
  return out;
}

// Segments (frame indices at the clip's fps) -> timing rows in 60 fps frames.
function rows(segs, fps, values, { scale = 1, base = 0, part = '', channel = '' } = {}) {
  const f60 = (i) => Math.round((i / fps) * 60);
  const val = (x) => +(base + scale * x).toFixed(3);
  return segs.map((s, i) => ({
    part, channel, segment: i + 1, start: f60(s.start), duration: Math.max(1, f60(s.end) - f60(s.start)), from: val(s.from), to: val(s.to), easing: s.easing,
    ...(s.overshoot ? { overshoot: s.overshoot, peak: { frame: f60(s.peak), value: val(values[s.peak]) } } : {}),
    ...(s.spring ? { spring: { oscillations: s.spring.oscillations, damping: s.spring.damping } } : {}),
    fitError: s.rmse,
  }));
}

// Keys for a state `frames` long (60 fps): each move from its start to its end,
// through its overshoot peak and a spring's turning points.
function keysOf(segs, fps, values, stateFrames, { scale = 1, base = 0 } = {}) {
  const t = (i) => Math.max(0, Math.min(1, Math.round(((i / fps) * 60)) / stateFrames));
  const val = (x) => +(base + scale * x).toFixed(3);
  const keys = [];
  const put = (i, v, ease) => { const k = { t: +t(i).toFixed(4), v: val(v), ...(ease && ease !== 'inout' ? { ease } : {}) }; const last = keys[keys.length - 1]; if (last && Math.abs(last.t - k.t) < 1e-9) Object.assign(last, k); else keys.push(k); };
  if (!segs.length) return [{ t: 0, v: val(values[0] || 0) }, { t: 1, v: val(values[0] || 0) }];
  if (segs[0].start > 0) put(0, values[0], 'hold');
  for (const s of segs) {
    put(s.start, s.from, s.easing);
    if (s.overshoot) {
      put(s.peak, values[s.peak], 'inout');
      for (const i of (s.spring && s.spring.turns) || []) put(i, values[i], 'inout');
    }
    put(s.end, s.to, 'hold');
  }
  if (keys[keys.length - 1].t < 1) keys.push({ t: 1, v: keys[keys.length - 1].v });
  return keys;
}

// "x,y" in video pixels, or fractions of its size (both at most 1 with a point: 0.5,0.4).
function point(text, vw, vh, name = 'point') {
  const m = /^\s*(-?[\d.]+)\s*,\s*(-?[\d.]+)\s*$/.exec(String(text));
  if (!m) throw new Error(`--${name} x,y (video pixels, or fractions like 0.5,0.4)`);
  let [x, y] = [+m[1], +m[2]];
  if (x <= 1 && y <= 1 && /\./.test(m[1] + m[2])) { x *= vw; y *= vh; }
  if (!(x >= 0 && x <= vw && y >= 0 && y <= vh)) throw new Error(`--${name} ${text} is outside the ${vw}x${vh} video`);
  return [x, y];
}

// Frames (extract()'s result) and a point to follow -> what the clip says.
// point and pivot are in video pixels. -> {channel, values, segs, rows, quality}
function analyse(ex, { point: pt, pivot = null, channel = 'auto', minFrames, restFrac } = {}) {
  if (ex.frames.length < 4) throw new Error(`only ${ex.frames.length} frames: the clip (or --from/--to) is too short`);
  const k = ex.k || 1;
  const pts = track(ex.frames, ex.w, ex.h, pt[0] / k, pt[1] / k).map((p) => ({ x: p.x * k, y: p.y * k, err: p.err }));
  const sig = signal(pts, { channel, pivot });
  const segs = fit(sig.values, { minFrames, restFrac });
  const errs = pts.map((p) => p.err);
  // Tracking quality: the mean grey-level difference per pixel of the match (0..255); above ~25 it likely lost the point.
  const quality = { meanError: +(errs.reduce((a, b) => a + b, 0) / errs.length).toFixed(2), worstError: +Math.max(...errs).toFixed(2), worstFrame: errs.indexOf(Math.max(...errs)) };
  return { channel: sig.channel, values: sig.values, points: pts, segs, quality };
}

module.exports = { probe, extract, track, signal, fit, rows, keysOf, curve, point, analyse };
