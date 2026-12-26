// Pose takes: motion captured from a person on camera (the studio's Capture, a
// webcam or a video), tracked in the browser by MediaPipe's pose and face
// landmarkers, saved as <name>.pose.json:
//
//   { "rigkit-pose": 1, "fps": 30, "width": 1280, "height": 720, "source": "webcam",
//     "frames": [ { "t": 0.033,                      // seconds from the start
//                   "w": [[x, y, z, visibility] × 33],  // body, in metres, round the hips (MediaPipe's world landmarks)
//                   "i": [[x, y] × 33],                 // body on the picture, 0..1 (for travel)
//                   "f": { "jawOpen": 0.4, … } } … ] }  // face scores (MediaPipe's blendshapes), when tracked
//
// skeleton(take) turns a take into the joint positions the mocap code reads
// (like a Stick Nodes figure, but in 3D), so a take goes onto a character
// exactly as a clip does: rigkit anim <char> from-mocap take.pose.json.
// faceKeys() turns the face scores into the character's expressions over
// time: each expression group's option is picked by its name (open, smile,
// frown, blink, wide, angry…), held at least a few frames so it doesn't flicker.
'use strict';
const fs = require('fs');

const RE = /\.pose\.json$/i;

// MediaPipe's 33 body landmarks (the person's own left and right).
const LM = { nose: 0, earL: 7, earR: 8, shoulderL: 11, shoulderR: 12, elbowL: 13, elbowR: 14, wristL: 15, wristR: 16, indexL: 19, indexR: 20, hipL: 23, hipR: 24, kneeL: 25, kneeR: 26, ankleL: 27, ankleR: 28, toeL: 31, toeR: 32 };

function read(file) {
  const j = JSON.parse(fs.readFileSync(file, 'utf8'));
  if (!j || j['rigkit-pose'] !== 1 || !Array.isArray(j.frames)) throw new Error('not a pose take (rigkit-pose 1)');
  return j;
}

// The take at a steady frame rate: each output frame takes the nearest tracked
// frame. A frame counts if it has a body or a face; a frame that lost the body
// keeps the last body found (and the face likewise).
function steady(take) {
  const fps = take.fps || 30;
  const has = (f) => f && ((Array.isArray(f.w) && f.w.length >= 33) || (f.f && Object.keys(f.f).length));
  const got = take.frames.map((f, i) => ({ t: f && f.t != null ? f.t : i / fps, f })).filter((x) => has(x.f));
  if (got.length < 2) throw new Error('nobody in the take: the camera found no body and no face');
  const t0 = got[0].t, t1 = got[got.length - 1].t;
  const n = Math.max(2, Math.round((t1 - t0) * fps) + 1);
  const out = [];
  let k = 0, w = null, i = null, fc = null;
  for (const x of got) if (x.f.w && x.f.w.length >= 33) { w = x.f.w; i = x.f.i; break; }
  for (let s = 0; s < n; s++) {
    const t = t0 + s / fps;
    while (k < got.length - 1 && Math.abs(got[k + 1].t - t) <= Math.abs(got[k].t - t)) k++;
    const f = got[k].f;
    if (f.w && f.w.length >= 33) { w = f.w; i = f.i; }
    if (f.f && Object.keys(f.f).length) fc = f.f;
    out.push({ w, i, f: fc });
  }
  const bodies = got.filter((x) => x.f.w && x.f.w.length >= 33).length;
  const faces = got.filter((x) => x.f.f && Object.keys(x.f.f).length).length / got.length;
  return { fps, frames: out, seconds: (n - 1) / fps, lost: take.frames.length - bodies, bodies, faces };
}

const mid = (a, b) => a.map((v, d) => (v + b[d]) / 2);
// Small shakes in the tracking out: each joint averaged with its neighbours in time.
function smooth(seq, r = 2) {
  return seq.map((_, i) => {
    const lo = Math.max(0, i - r), hi = Math.min(seq.length - 1, i + r);
    const acc = seq[i].map(() => [0, 0, 0]);
    for (let k = lo; k <= hi; k++) seq[k].forEach((p, j) => { for (let d = 0; d < 3; d++) acc[j][d] += p[d]; });
    return acc.map((p) => p.map((v) => v / (hi - lo + 1)));
  });
}

// Which body points the camera really saw: in the picture and with
// MediaPipe's visibility over SEEN, for at least half the take. (MediaPipe
// guesses the rest: legs under a desk, a hand out of the frame.)
const SEEN = 0.5;
function seenPoints(frames) {
  const withBody = frames.filter((f) => f.w);
  const count = new Array(33).fill(0);
  for (const f of withBody) for (let k = 0; k < 33; k++) {
    const vis = f.w[k][3] == null ? 1 : f.w[k][3];
    const p = f.i && f.i[k];
    const inside = !p || (p[0] > -0.02 && p[0] < 1.02 && p[1] > -0.02 && p[1] < 1.02);
    if (vis >= SEEN && inside) count[k]++;
  }
  return count.map((c) => withBody.length > 0 && c / withBody.length >= 0.5);
}

// A limb that leaves the picture for a while: the tracker still guesses where
// it is, and flails. From the first point outside, a short absence is bridged
// (from where it was to where it comes back); a longer one lets it hang at
// rest, eased in and out. Changes raw in place; -> [{what, seconds}] of the longer ones.
const BRIDGE = 0.35, EASE = 0.3;
function relaxOut(raw, S, J, limbs) {
  const n = raw.length, fps = S.fps, said = [];
  const outside = (f, k) => { const p = f.i && f.i[k]; return !!p && (p[0] < 0 || p[0] > 1 || p[1] < 0 || p[1] > 1); };
  const ez = (x) => { const c = Math.max(0, Math.min(1, x)); return c * c * (3 - 2 * c); };
  for (const L of limbs) {
    // The first point of the limb outside, per frame (pts.length: all in).
    const from = S.frames.map((f) => { for (let q = 1; q < L.pts.length; q++) if (outside(f, L.pts[q])) return q; return L.pts.length; });
    let away = 0;
    for (let q = 1; q < L.pts.length; q++) {
      const j = L.joints[q], up = L.joints[q - 1];
      const lens = []; for (let i = 0; i < n; i++) if (from[i] > q) lens.push(Math.hypot(...raw[i][j].map((v, d) => v - raw[i][up][d])));
      if (!lens.length) continue;
      lens.sort((a, b) => a - b);
      const len = lens[Math.floor(lens.length * 0.8)];
      // This bone's way from its joint, seen or worked out, kept before the frames change.
      const dir = raw.map((p) => p[j].map((v, d) => v - p[up][d]));
      for (let i = 0; i < n; i++) {
        if (from[i] > q) continue;
        let e = i; while (e + 1 < n && from[e + 1] <= q) e++;
        const a = i > 0 ? dir[i - 1] : null, b = e < n - 1 ? dir[e + 1] : null, secs = (e - i + 1) / fps;
        const hang = [0, -len, 0];
        for (let k = i; k <= e; k++) {
          const u = (k - i + 1) / (e - i + 2);
          let v;
          if (secs <= BRIDGE && a && b) v = a.map((x, d) => x + (b[d] - x) * u);
          else {
            const wa = a ? 1 - ez((k - i + 1) / fps / EASE) : 0, wb = b ? 1 - ez((e + 1 - k) / fps / EASE) : 0;
            v = hang.map((x, d) => x + (a ? (a[d] - x) * wa : 0) + (b ? (b[d] - x) * wb : 0));
          }
          dir[k] = v;
        }
        if (q === L.pts.length - 1 && secs > BRIDGE) away += secs;
        i = e;
      }
      L.dirs = L.dirs || []; L.dirs[q] = dir;
    }
    // Put the limb back together from its top.
    if (from.some((x) => x < L.pts.length)) for (let i = 0; i < n; i++) if (from[i] < L.pts.length) for (let q = from[i]; q < L.pts.length; q++) if (L.dirs && L.dirs[q]) raw[i][L.joints[q]] = raw[i][L.joints[q - 1]].map((v, d) => v + L.dirs[q][i][d]);
    if (away) said.push({ what: L.what, seconds: +away.toFixed(1) });
  }
  return said;
}

// The skeleton the mocap code reads: joints (BVH names, so the usual roles
// apply) and their positions per frame, y up, metres. Only what the camera saw
// is in it: a limb goes as far as its points were seen (an arm whose hand left
// the frame keeps its upper arm), the torso needs the hips, the head the
// shoulders and ears. Parts with no joint keep their own motion. The body's
// travel across the picture is put back (world landmarks are centred on the
// hips), scaled from the picture to metres by the person's shoulders.
// No body at all (a face close up): joints is empty and only the face is used.
function skeleton(take) {
  const S = steady(take);
  const L = LM;
  const seen = seenPoints(S.frames);
  const ok = (...ks) => ks.every((k) => seen[k]);
  const J = [], at = []; // joints, and how to place each: (P) => [x, y, z]
  const add = (name, parent, f, end = false) => { J.push({ name, parent, end, offset: [0, 0, 0], channels: [] }); at.push(f); return J.length - 1; };
  const notes = [];
  const missing = [];
  const limbs = []; // each limb's points and the joints standing at them, root first
  const body = S.bodies >= 2 && ok(L.shoulderL, L.shoulderR);
  if (body) {
    const hipsSeen = ok(L.hipL, L.hipR);
    const neck = (P) => mid(P(L.shoulderL), P(L.shoulderR));
    // The root: the hips when seen; else a point under the shoulders that only
    // anchors the arms (named so it drives no part).
    const root = hipsSeen ? add('Hips', -1, (P) => mid(P(L.hipL), P(L.hipR))) : add('Base', -1, (P) => neck(P).map((v, d) => v - (d === 1 ? 0.5 : 0)));
    const chest = hipsSeen ? add('Spine', root, (P) => mid(P(L.hipL), P(L.hipR))) : add('Upper', root, neck);
    if (!hipsSeen) missing.push('the torso');
    if (ok(L.earL, L.earR) || ok(L.nose)) {
      const headAt = (P) => (ok(L.earL, L.earR) ? mid(P(L.earL), P(L.earR)) : P(L.nose));
      const head = add('Head', chest, neck);
      add('Head_end', head, (P) => { const h = headAt(P), n = neck(P); return h.map((v, d) => v + (v - n[d]) * 0.35); }, true);
    } else { add('Upper_end', chest, neck, true); missing.push('the head'); }
    // A limb, as far as it was seen: joint k stands at point k when point k+1 was seen.
    // bones: what each piece is called in a note (the person's own left and right).
    const limb = (side, pts, names, parent, bones) => {
      let p = parent, k = 0;
      for (; k < names.length && ok(pts[k], pts[k + 1]); k++) { const pt = pts[k]; p = add(side + names[k], p, (P) => P(pt)); }
      if (k) limbs.push({ what: `the ${side.toLowerCase()} ${bones[bones.length - 1] === 'hand' ? 'arm' : 'leg'}`, pts: pts.slice(0, k + 1), joints: Array.from({ length: k }, (_, q) => p - k + 1 + q).concat(p + 1) });
      if (k) { const last = pts[k]; add(side + names[k - 1] + '_end', p, (P) => P(last), true); }
      if (k < names.length) missing.push(k ? `the ${side.toLowerCase()} ${bones.slice(k).join(' and ')}` : `the ${side.toLowerCase()} ${bones[bones.length - 1] === 'hand' ? 'arm' : 'leg'}`);
    };
    limb('Left', [L.shoulderL, L.elbowL, L.wristL, L.indexL], ['Arm', 'ForeArm', 'Hand'], chest, ['upper arm', 'forearm', 'hand']);
    limb('Right', [L.shoulderR, L.elbowR, L.wristR, L.indexR], ['Arm', 'ForeArm', 'Hand'], chest, ['upper arm', 'forearm', 'hand']);
    if (hipsSeen) {
      limb('Left', [L.hipL, L.kneeL, L.ankleL, L.toeL], ['UpLeg', 'Leg', 'Foot'], root, ['thigh', 'shin', 'foot']);
      limb('Right', [L.hipR, L.kneeR, L.ankleR, L.toeR], ['UpLeg', 'Leg', 'Foot'], root, ['thigh', 'shin', 'foot']);
    } else missing.push('the legs');
  } else missing.push('the body');
  if (!body) notes.push('no body in the take: only the face is used');
  if (missing.length && body) notes.push(`the camera didn't see ${missing.join(', ')}: ${missing.length > 1 ? 'those parts keep their' : 'that part keeps its'} own motion`);

  const aspect = (take.width || 16) / (take.height || 9);
  // Metres per picture height, from the shoulders' width (seen whenever there's a body).
  // (Seen bones' lengths across the picture, in 3D and in the picture: the
  // same plane, so a turned body doesn't stretch it.)
  const BONES = [[L.shoulderL, L.shoulderR], [L.shoulderL, L.elbowL], [L.shoulderR, L.elbowR], [L.elbowL, L.wristL], [L.elbowR, L.wristR], [L.hipL, L.hipR], [L.shoulderL, L.hipL], [L.shoulderR, L.hipR], [L.hipL, L.kneeL], [L.hipR, L.kneeR]].filter(([x, y]) => seen[x] && seen[y]);
  const span = (f) => BONES.reduce((n, [x, y]) => n + Math.hypot(f.w[x][0] - f.w[y][0], f.w[x][1] - f.w[y][1]), 0);
  const spanImg = (f) => BONES.reduce((n, [x, y]) => n + Math.hypot((f.i[x][0] - f.i[y][0]) * aspect, f.i[x][1] - f.i[y][1]), 0);
  const ratios = body && BONES.length ? S.frames.filter((f) => f.w && f.i && f.i.length >= 33).map((f) => span(f) / (spanImg(f) || 1e-9)).sort((a, b) => a - b) : [];
  const m = ratios.length ? ratios[ratios.length >> 1] : 0;
  const anchor = (f) => (ok(L.hipL, L.hipR) ? mid(f.i[L.hipL], f.i[L.hipR]) : mid(f.i[L.shoulderL], f.i[L.shoulderR]));
  const first = S.frames.find((f) => f.i && f.i.length >= 33);
  const a0 = first ? anchor(first) : [0.5, 0.5];
  // Where each point is: across and up from the picture (what the camera saw,
  // in metres by the shoulders' scale; MediaPipe's 3D guesses drift, worst
  // when the hips are out of the picture), and depth from its 3D estimate (only
  // a side view uses it). Here: y up, z towards the camera. The picture
  // carries the body's travel too.
  const raw = !J.length ? [] : S.frames.map((f) => {
    const pic = f.i && f.i.length >= 33;
    const P = pic
      ? (k) => [(f.i[k][0] - a0[0]) * aspect * m, -(f.i[k][1] - a0[1]) * m, -f.w[k][2]]
      : (k) => [f.w[k][0], -f.w[k][1], -f.w[k][2]];
    return at.map((g) => g(P));
  });
  // Facing: how square the shoulders are to the camera (1 face on, 0 side on),
  // the median over the take of their 3D line's share across the picture.
  const sq = body ? S.frames.filter((f) => f.w).map((f) => { const dx = f.w[L.shoulderL][0] - f.w[L.shoulderR][0], dz = f.w[L.shoulderL][2] - f.w[L.shoulderR][2]; return Math.abs(dx) / (Math.hypot(dx, dz) || 1); }).sort((a, b) => a - b) : [];
  const facing = sq.length ? +sq[sq.length >> 1].toFixed(2) : null;
  const out = raw.length ? relaxOut(raw, S, J, limbs) : [];
  if (out.length) notes.push(`${out.map((o) => `${o.what} left the picture for ${o.seconds} s`).join(', ')}: ${out.length > 1 ? 'they hang' : 'it hangs'} at rest until ${out.length > 1 ? 'they are' : 'it is'} back`);
  const positions = raw.length ? smooth(raw) : [];
  if (S.lost && body) notes.push(`${S.lost} of ${take.frames.length} frames had no body found; they hold the frame before`);
  return {
    joints: J, positions, frames: S.frames.length, frameTime: 1 / S.fps,
    take: { facing, width: take.width, height: take.height, source: take.source || 'camera', seconds: +S.seconds.toFixed(2), faces: S.faces, frames: S.frames, fps: S.fps, notes, body: J.length > 0, missing },
  };
}

// ---- the face -------------------------------------------------------------------
// What the face does, 0..1, from MediaPipe's scores.
const avg = (f, a, b) => ((f[a] || 0) + (f[b] || 0)) / 2;
const FACE = {
  open: (f) => f.jawOpen || 0,
  smile: (f) => avg(f, 'mouthSmileLeft', 'mouthSmileRight'),
  frown: (f) => Math.max(avg(f, 'mouthFrownLeft', 'mouthFrownRight') * 1.6, avg(f, 'mouthStretchLeft', 'mouthStretchRight') * 0.8),
  pucker: (f) => Math.max(f.mouthPucker || 0, f.mouthFunnel || 0),
  blink: (f) => avg(f, 'eyeBlinkLeft', 'eyeBlinkRight'),
  wide: (f) => Math.max(avg(f, 'eyeWideLeft', 'eyeWideRight'), (f.browInnerUp || 0) * 0.8),
  angry: (f) => avg(f, 'browDownLeft', 'browDownRight'),
  squint: (f) => avg(f, 'eyeSquintLeft', 'eyeSquintRight'),
};
// Which option names mean what (an option can mean more than one: laugh).
const MEANS = [
  ['open', /open|ah\b|aah|talk|shout|yell|scream|gasp|pant|laugh|mouth-?o\b/i],
  ['smile', /smile|happy|grin|joy|laugh|glad|cheer/i],
  ['frown', /frown|sad|upset|cry|unhappy|sulk/i],
  ['pucker', /^o$|^oh|ooh|pucker|kiss|whistle|surpris/i],
  ['blink', /blink|closed?|shut|sleep/i],
  ['wide', /wide|surpris|shock|scared|fright|amaz/i],
  ['angry', /angry|mad|annoyed|furious|cross|grump/i],
  ['squint', /squint|sly|suspic|skeptic/i],
];
const NEUTRAL = /flat|neutral|rest|normal|calm|plain|default|idle|none|still/i;
const ENOUGH = 0.35; // a score past this shows; below, the group's resting option

// How a group's options read: option -> the face actions it means.
function meaningOf(options) {
  const out = {};
  for (const o of options) { const m = MEANS.filter(([, re]) => re.test(o)).map(([k]) => k); if (m.length) out[o] = m; }
  return out;
}

// switches: the character's expression groups {group: {default, options: {name: [...]}}}.
// span: [from, to] seconds of the take the state uses. hold: frames an option must last.
// -> { keys: {group: [{t, v}]} with t 0..1 over the span, used: {group: {option: action}}, notes }
function faceKeys(info, switches, span, { hold = 3 } = {}) {
  const notes = [];
  const keys = {}, used = {};
  if (!info || !info.faces) return { keys, used, notes: info ? ['no face in the take: only the body moves'] : [] };
  const f0 = Math.max(0, Math.round(span[0] * info.fps)), f1 = Math.min(info.frames.length - 1, Math.round(span[1] * info.fps));
  const len = Math.max(1, f1 - f0);
  for (const [group, g] of Object.entries(switches || {})) {
    const options = Object.keys((g && g.options) || {});
    const means = meaningOf(options);
    if (!Object.keys(means).length) continue; // nothing in it a face can show (a shape variant, say)
    const rest = options.find((o) => NEUTRAL.test(o) && !means[o]) || (g.default && !means[g.default] ? g.default : null) || g.default || options[0];
    const pick = (f) => {
      let best = rest, score = ENOUGH;
      for (const [o, acts] of Object.entries(means)) for (const a of acts) { const s = FACE[a](f || {}); if (s > score) { score = s; best = o; } }
      return best;
    };
    // Each frame's pick, then only changes that last `hold` frames.
    const raw = [];
    let last = null;
    for (let i = f0; i <= f1; i++) { last = (info.frames[i] || {}).f || last; raw.push(pick(last)); }
    const out = [];
    let cur = raw[0];
    out.push({ t: 0, v: cur });
    for (let i = 1; i < raw.length; i++) {
      if (raw[i] === cur) continue;
      let k = i; while (k < raw.length && raw[k] === raw[i]) k++;
      if (k - i >= hold || k === raw.length) { cur = raw[i]; out.push({ t: +(i / len).toFixed(4), v: cur }); i = k - 1; }
    }
    keys[group] = out.length > 1 || out[0].v !== g.default ? out : [];
    if (!keys[group].length) delete keys[group];
    used[group] = Object.fromEntries(Object.entries(means).map(([o, a]) => [o, a.join('/')]));
  }
  if (!Object.keys(used).length) notes.push('the character has no expression a face can drive (options named like open, smile, frown, blink, wide, angry)');
  else if (info.faces < 0.5) notes.push(`a face was found in ${Math.round(info.faces * 100)}% of the take; elsewhere the face holds`);
  return { keys, used, notes };
}

// Lip sync: a mouth's key shapes, by the mouth shapes people name them for
// (visemes): each follows the lips the camera saw, smoothly.
const LIPS = {
  open: (f) => f.jawOpen || 0,                                                       // ah
  wide: (f) => Math.max(avg(f, 'mouthStretchLeft', 'mouthStretchRight') * 1.5, avg(f, 'mouthSmileLeft', 'mouthSmileRight') * 0.8), // ee
  round: (f) => f.mouthPucker || 0,                                                  // oo
  funnel: (f) => f.mouthFunnel || 0,                                                 // oh
  closed: (f) => Math.max(f.mouthClose || 0, avg(f, 'mouthPressLeft', 'mouthPressRight'), avg(f, 'mouthRollLower', 'mouthRollUpper')), // m, b, p
  bite: (f) => Math.max(f.mouthRollLower || 0, ((f.mouthUpperUpLeft || 0) + (f.mouthUpperUpRight || 0)) / 2) * (1 - (f.jawOpen || 0)), // f, v
  smile: (f) => avg(f, 'mouthSmileLeft', 'mouthSmileRight'),
  frown: (f) => avg(f, 'mouthFrownLeft', 'mouthFrownRight') * 1.6,
};
const LIP_NAMES = [
  ['open', /^(open|ah|aa|a|jaw|talk)$/i],
  ['wide', /^(wide|ee|e|i|stretch|teeth)$/i],
  ['round', /^(oo|u|w|q|round|pucker|kiss)$/i],
  ['funnel', /^(oh|o|funnel)$/i],
  ['closed', /^(closed?|m|b|p|mbp|press|shut)$/i],
  ['bite', /^(f|v|fv|bite)$/i],
  ['smile', /smile|grin|happy/i],
  ['frown', /frown|sad/i],
];
const MOUTH = /mouth|lip|jaw|^m[A-Z]/;
// What a key shape follows: a mouth's by its viseme name, others like expressions.
function shapeAction(part, key) {
  if (MOUTH.test(part)) { const m = LIP_NAMES.find(([, re]) => re.test(key)); if (m) return { score: LIPS[m[0]], name: m[0] === 'open' ? 'jaw open' : `lips ${m[0]}` }; }
  const a = (meaningOf([key])[key] || [])[0];
  return a ? { score: FACE[a], name: a } : null;
}

// Dynamic layers: key shapes named like a face action (open, smile, wide...;
// on a mouth: ah, ee, oo, oh, m: lip sync) follow its score smoothly, not as
// a switch. shapes: [{part, key}].
// -> { keys: {part: {'k:<key>': [{t, v, ease: 'linear'}]}}, used: {part: {key: action}}, notes }
function shapeKeys(info, shapes, span, { perSecond = 15 } = {}) {
  const keys = {}, used = {}, notes = [];
  if (!info || !info.faces || !shapes || !shapes.length) return { keys, used, notes };
  const f0 = Math.max(0, Math.round(span[0] * info.fps)), f1 = Math.min(info.frames.length - 1, Math.round(span[1] * info.fps));
  const len = Math.max(1, f1 - f0);
  // Each frame's face (the last one seen where none was).
  const faces = [];
  let last = {};
  for (let i = f0; i <= f1; i++) { last = (info.frames[i] || {}).f || last; faces.push(last); }
  const step = Math.max(1, Math.round(info.fps / perSecond));
  for (const { part, key } of shapes) {
    const act = shapeAction(part, key);
    if (!act) { notes.push(`${part}'s key shape "${key}": no face movement goes by that name (open, wide, smile; on a mouth also ee, oo, oh, m, f), so it keeps its keys`); continue; }
    // A score of 0.7 is about all a face gives: that shows the whole key shape.
    const raw = faces.map((f) => Math.min(1, act.score(f) / 0.7));
    const smooth = raw.map((v, i) => (raw[Math.max(0, i - 1)] + v * 2 + raw[Math.min(raw.length - 1, i + 1)]) / 4);
    const ks = [];
    for (let i = 0; i < smooth.length; i += step) ks.push({ t: +(i / len).toFixed(4), v: +smooth[i].toFixed(3), ease: 'linear' });
    if (ks[ks.length - 1].t < 1) ks.push({ t: 1, v: +smooth[smooth.length - 1].toFixed(3), ease: 'linear' });
    // Drop keys a straight line through their neighbours already gives.
    const out = [ks[0]];
    for (let i = 1; i < ks.length - 1; i++) {
      const a = out[out.length - 1], b = ks[i + 1], v = a.v + (b.v - a.v) * ((ks[i].t - a.t) / (b.t - a.t || 1));
      if (Math.abs(v - ks[i].v) > 0.02) out.push(ks[i]);
    }
    out.push(ks[ks.length - 1]);
    if (out.every((k) => k.v < 0.02)) continue; // the face never did it
    (keys[part] = keys[part] || {})[`k:${key}`] = out;
    (used[part] = used[part] || {})[key] = act.name;
  }
  return { keys, used, notes };
}

module.exports = { RE, LM, read, steady, seenPoints, skeleton, faceKeys, shapeKeys, meaningOf, FACE };
