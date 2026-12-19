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
// frame (a lost frame keeps the last one found).
function steady(take) {
  const fps = take.fps || 30;
  const got = take.frames.map((f, i) => ({ t: f && f.t != null ? f.t : i / fps, f })).filter((x) => x.f && Array.isArray(x.f.w) && x.f.w.length >= 33);
  if (got.length < 2) throw new Error('the take has no body in it: stand where the camera sees you, head to feet');
  const t0 = got[0].t, t1 = got[got.length - 1].t;
  const n = Math.max(2, Math.round((t1 - t0) * fps) + 1);
  const out = [];
  let k = 0;
  for (let i = 0; i < n; i++) {
    const t = t0 + i / fps;
    while (k < got.length - 1 && Math.abs(got[k + 1].t - t) <= Math.abs(got[k].t - t)) k++;
    out.push(got[k].f);
  }
  // How much of the take had a face in it.
  const faces = got.filter((x) => x.f.f && Object.keys(x.f.f).length).length / got.length;
  return { fps, frames: out, seconds: (n - 1) / fps, lost: take.frames.length - got.length, faces };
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

// The skeleton the mocap code reads: joints (BVH names, so the usual roles
// apply) and their positions per frame, y up, metres. The hips' travel across
// the picture is put back (world landmarks are centred on the hips), scaled
// from the picture to metres by the person's torso.
function skeleton(take) {
  const S = steady(take);
  const names = [['Hips', -1], ['Spine', 0], ['Head', 1], ['Head_end', 2, true],
    ['LeftUpLeg', 0], ['LeftLeg', 4], ['LeftFoot', 5], ['LeftFoot_end', 6, true],
    ['RightUpLeg', 0], ['RightLeg', 8], ['RightFoot', 9], ['RightFoot_end', 10, true],
    ['LeftArm', 1], ['LeftForeArm', 12], ['LeftHand', 13], ['LeftHand_end', 14, true],
    ['RightArm', 1], ['RightForeArm', 16], ['RightHand', 17], ['RightHand_end', 18, true]];
  const joints = names.map(([name, parent, end]) => ({ name, parent, end: !!end, offset: [0, 0, 0], channels: [] }));
  const aspect = (take.width || 16) / (take.height || 9);
  const torso = (w) => Math.hypot(...mid(w[LM.shoulderL], w[LM.shoulderR]).slice(0, 3).map((v, d) => v - mid(w[LM.hipL], w[LM.hipR])[d]));
  const torsoImg = (i) => { const s = mid(i[LM.shoulderL], i[LM.shoulderR]), h = mid(i[LM.hipL], i[LM.hipR]); return Math.hypot((s[0] - h[0]) * aspect, s[1] - h[1]); };
  // Metres per picture height: the median over the take (steadier than per frame).
  const ratios = S.frames.filter((f) => Array.isArray(f.i) && f.i.length >= 33).map((f) => torso(f.w) / (torsoImg(f.i) || 1e-9)).sort((a, b) => a - b);
  const m = ratios.length ? ratios[ratios.length >> 1] : 0;
  const hip0 = S.frames[0].i ? mid(S.frames[0].i[LM.hipL], S.frames[0].i[LM.hipR]) : [0.5, 0.5];
  const raw = S.frames.map((f) => {
    // MediaPipe: x right on the picture, y down, z away from the camera. Here: y up, z towards it.
    const P = (k) => [f.w[k][0], -f.w[k][1], -f.w[k][2]];
    const hipImg = f.i && f.i.length >= 33 ? mid(f.i[LM.hipL], f.i[LM.hipR]) : hip0;
    const move = [(hipImg[0] - hip0[0]) * aspect * m, -(hipImg[1] - hip0[1]) * m, 0];
    const at = (p) => p.map((v, d) => v + move[d]);
    const hips = mid(P(LM.hipL), P(LM.hipR)), neck = mid(P(LM.shoulderL), P(LM.shoulderR)), head = mid(P(LM.earL), P(LM.earR));
    // The head bone: from the neck up through the ears, a little past them.
    const top = head.map((v, d) => v + (v - neck[d]) * 0.35);
    return [hips, hips, neck, top,
      P(LM.hipL), P(LM.kneeL), P(LM.ankleL), P(LM.toeL),
      P(LM.hipR), P(LM.kneeR), P(LM.ankleR), P(LM.toeR),
      P(LM.shoulderL), P(LM.elbowL), P(LM.wristL), P(LM.indexL),
      P(LM.shoulderR), P(LM.elbowR), P(LM.wristR), P(LM.indexR)].map(at);
  });
  const positions = smooth(raw);
  const notes = [];
  if (S.lost) notes.push(`${S.lost} of ${take.frames.length} frames had no body found; they hold the frame before`);
  if (!m) notes.push('no travel: the take has no picture positions');
  return {
    joints, positions, frames: positions.length, frameTime: 1 / S.fps,
    take: { source: take.source || 'camera', seconds: +S.seconds.toFixed(2), faces: S.faces, frames: S.frames, fps: S.fps, notes },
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

module.exports = { RE, LM, read, steady, skeleton, faceKeys, meaningOf, FACE };
