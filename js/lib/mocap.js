// Motion capture onto a rig: a BVH clip (FBX through the user's own Blender)
// seen from the side, each bone's angle turned into its part's rotation.
//
//   rigkit anim <char> from-mocap <clip.bvh|clip.fbx> [--state walk] [--view side]
//        [--from 1.2 --to 2.3 | --cycle] [--frames N] [--facing right|left]
//        [--map map.json] [--json] [--apply]
//
// What it does: forward kinematics per frame; the bones projected onto the
// side plane (forward and up); each mapped part turned so its bone points the
// way the actor's does, relative to the part's own rest direction (from the
// rig's pivots), minus its parent's turn; the hips' height becomes the hips
// part's y (a bob), scaled by leg length. Travel is taken out (in place) and
// reported per cycle, for the game's speed and `rigkit gait`.
//
// Works for characters with real limbs seen from the side. A front or back
// view can't show motion towards the camera, and parts without a bone (a tail,
// ears) keep their own animation.
'use strict';
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

// ---- BVH -------------------------------------------------------------------
function parse(text) {
  const tok = text.split(/\s+/).filter(Boolean);
  let i = 0;
  const joints = [];
  const expect = (w) => { if (tok[i++] !== w) throw new Error(`BVH: expected "${w}" near token ${i}`); };
  function joint(parent) {
    const kind = tok[i++];
    const name = kind === 'End' ? (tok[i++], `${joints[parent].name}_end`) : tok[i++].replace(/^.*:/, '');
    const j = { name, parent, offset: [0, 0, 0], channels: [], end: kind === 'End' };
    const me = joints.push(j) - 1;
    expect('{');
    while (tok[i] !== '}') {
      const w = tok[i++];
      if (w === 'OFFSET') j.offset = [+tok[i++], +tok[i++], +tok[i++]];
      else if (w === 'CHANNELS') { const n = +tok[i++]; j.channels = tok.slice(i, i + n); i += n; }
      else if (w === 'JOINT' || w === 'End') { i--; joint(me); }
      else throw new Error(`BVH: unexpected "${w}"`);
    }
    i++;
  }
  expect('HIERARCHY');
  if (tok[i] !== 'ROOT') throw new Error('BVH: no ROOT joint');
  joint(-1);
  expect('MOTION'); expect('Frames:');
  const frames = +tok[i++];
  expect('Frame'); expect('Time:');
  const frameTime = +tok[i++];
  const width = joints.reduce((n, j) => n + j.channels.length, 0);
  const data = [];
  for (let f = 0; f < frames; f++) { data.push(tok.slice(i, i + width).map(Number)); i += width; }
  if (!frames || data[frames - 1].length !== width || data[frames - 1].some(Number.isNaN)) throw new Error('BVH: the motion data is short or not numbers');
  return { joints, frames, frameTime, data };
}

// 3x3 rotations, row-major.
const mul = (a, b) => [0, 1, 2].flatMap((r) => [0, 1, 2].map((c) => a[r * 3] * b[c] + a[r * 3 + 1] * b[3 + c] + a[r * 3 + 2] * b[6 + c]));
const apply = (m, v) => [0, 1, 2].map((r) => m[r * 3] * v[0] + m[r * 3 + 1] * v[1] + m[r * 3 + 2] * v[2]);
function rot(axis, deg) {
  const a = (deg * Math.PI) / 180, c = Math.cos(a), s = Math.sin(a);
  if (axis === 'X') return [1, 0, 0, 0, c, -s, 0, s, c];
  if (axis === 'Y') return [c, 0, s, 0, 1, 0, -s, 0, c];
  return [c, -s, 0, s, c, 0, 0, 0, 1];
}
const I3 = [1, 0, 0, 0, 1, 0, 0, 0, 1];

// World positions of every joint in one frame.
function pose(bvh, f) {
  if (bvh.positions) return bvh.positions[f]; // a skeleton given as positions (Stick Nodes)
  const row = bvh.data[f];
  let k = 0;
  const R = [], P = [];
  bvh.joints.forEach((j, n) => {
    let local = I3, t = j.offset;
    for (const c of j.channels) {
      const v = row[k++];
      if (/position$/.test(c)) { t = t === j.offset ? [...j.offset] : t; t['XYZ'.indexOf(c[0])] += v; }
      else local = mul(local, rot(c[0], v));
    }
    if (j.parent < 0) { R[n] = local; P[n] = t; }
    else { R[n] = mul(R[j.parent], local); P[n] = P[j.parent].map((x, d) => x + apply(R[j.parent], t)[d]); }
  });
  return P;
}

// ---- which joint drives which part ------------------------------------------
// Roles, with the BVH names they come under (Mixamo, CMU, 100STYLE and most
// exporters) and the part names they go to.
const ROLES = [
  ['hips', /^(hips|pelvis|root)$/i, /^s?(rig|root|hips|pelvis)$/i],
  ['spine', /^(spine1?|chest|spine2|upperchest)$/i, /torso|body|chest|spine/i],
  ['head', /^head$/i, /head/i],
  ['thigh', /^(left|right)(upleg|thigh|hip)$|^[lr](thigh|upleg|femur)$/i, /^(?!.*(shin|calf|lower|fore|arm)).*(leg|thigh)/i],
  ['shin', /^(left|right)(leg|shin|knee|calf)$|^[lr](shin|leg|tibia|calf)$/i, /shin|calf|lowerleg|knee/i],
  ['foot', /^(left|right)(foot|ankle)$|^[lr](foot|ankle)$/i, /foot|paw|boot/i],
  ['arm', /^(left|right)(arm|upperarm|shoulder2)$|^[lr](upperarm|humerus|arm)$/i, /^(?!.*(fore|hand|lower)).*arm/i],
  ['forearm', /^(left|right)(forearm|lowerarm|elbow)$|^[lr](forearm|lowerarm|radius)$/i, /fore|lowerarm|elbow/i],
  ['hand', /^(left|right)hand$|^[lr](hand|wrist)$/i, /hand|wrist/i],
];
// The bone a role's angle comes from: from this joint to the next one down.
const NEXT = { hips: 'spine', spine: 'head', thigh: 'shin', shin: 'foot', foot: 'toe', arm: 'forearm', forearm: 'hand' };
const TOE = /^(left|right)(toebase|toe|toes)$|^[lr](toe|toes)$/i;
const sideOfJoint = (n) => (/^(left|l(?=[A-Z_])|l_)/i.test(n) || /^L[A-Z]/.test(n) ? 'L' : /^(right|r(?=[A-Z_])|r_)/i.test(n) || /^R[A-Z]/.test(n) ? 'R' : '');
// A part's side: near/far (N/F) in a side view, or L/R.
const sideOfPart = (n) => (/(N|Near|_n)$/.test(n) ? 'near' : /(F|Far|_f)$/.test(n) ? 'far' : /(L|Left|_l)$/.test(n) ? 'L' : /(R|Right|_r)$/.test(n) ? 'R' : '');

function bvhRoles(bvh) {
  const out = {};
  bvh.joints.forEach((j, n) => {
    if (j.end) return;
    for (const [role, re] of ROLES) if (re.test(j.name)) { const k = role + sideOfJoint(j.name); if (out[k] === undefined) out[k] = n; }
    if (TOE.test(j.name)) out['toe' + sideOfJoint(j.name)] = n;
  });
  // No upper arm by name: a "Shoulder" whose child is the elbow is one (100STYLE,
  // where the collar bone is "Collar"; in Mixamo "Shoulder" is the collar bone).
  for (const sd of ['L', 'R']) {
    if (out['arm' + sd] !== undefined || out['forearm' + sd] === undefined) continue;
    const up = bvh.joints[out['forearm' + sd]].parent;
    if (up != null && /shoulder|clavicle|collar/i.test(bvh.joints[up].name) && !/collar|clavicle/i.test(bvh.joints[up].name)) out['arm' + sd] = up;
  }
  return out;
}

// A whole limb: what its parts follow from the top down.
const CHAINS = { arm: ['arm', 'forearm', 'hand'], leg: ['thigh', 'shin', 'foot'] };
const WHOLE = ['arm L', 'arm R', 'leg L', 'leg R'].map((x) => `whole ${x}`);
// The parts down a limb from its top: at each step the child with the most
// below it, the farther one if they tie. (A two-part leg: two parts.)
function chainOf(parts, top) {
  const kids = (n) => parts.filter((p) => p.parent === n);
  const deep = (n) => 1 + Math.max(0, ...kids(n).map((k) => deep(k.name)));
  const far = (a, b) => (a && b && a.pivot && b.pivot ? Math.hypot(a.pivot[0] - b.pivot[0], a.pivot[1] - b.pivot[1]) : 0);
  const out = [top];
  for (let n = parts.find((p) => p.name === top); n && out.length < 3;) {
    const k = kids(n.name).map((x) => [deep(x.name), far(x, n), x]).sort((a, b) => b[0] - a[0] || b[1] - a[1])[0];
    if (!k) break;
    n = k[2]; out.push(n.name);
  }
  return out;
}
// {part: 'forearm L'...} for a limb given from its top part. to: 'arm L', 'leg R'.
function wholeLimb(parts, top, to) {
  const m = /^(?:whole )?(arm|leg) ([LR])$/.exec(to);
  if (!m) throw new Error(`"${to}": one of ${WHOLE.join(', ')}`);
  return Object.fromEntries(chainOf(parts, top).map((n, i) => [n, `${CHAINS[m[1]][i]} ${m[2]}`]));
}

// Body setups: a whole view's choices at once. -> {part: role or ''}
//   swap        the person's left and right the other way round
//   four-legs   the person's arms move the front legs, their legs the hind legs
//   head-body   only the head and body follow (a blob, no arms or legs to move)
const SETUPS = ['auto', 'swap', 'four-legs', 'head-body'];
function setupLimbs(parts, how, map = {}) {
  const now = mapParts(parts, { map });
  const say = (x) => `${x.role}${x.side ? ` ${x.side}` : ''}`;
  if (how === 'auto') return {};
  if (how === 'swap') return Object.fromEntries(Object.entries(now).filter(([, x]) => x.side).map(([n, x]) => [n, say({ ...x, side: x.side === 'L' ? 'R' : 'L' })]).concat(Object.entries(map).filter(([, v]) => v === '')));
  if (how === 'head-body') return Object.fromEntries(Object.entries(now).filter(([, x]) => !['head', 'spine', 'hips'].includes(x.role)).map(([n]) => [n, '']));
  if (how !== 'four-legs') throw new Error(`"${how}": one of ${SETUPS.join(', ')}`);
  const LEG = /leg|thigh|paw|hoof|arm|limb/i, isLeg = (n) => LEG.test(n), by = Object.fromEntries(parts.map((p) => [p.name, p]));
  const inLeg = (p) => { let q = p.parent; while (q && by[q]) { if (isLeg(q)) return true; q = by[q].parent; } return false; };
  const tops = parts.filter((p) => isLeg(p.name) && p.pivot && !inLeg(p));
  if (tops.length < 3) throw new Error(`four legs need three or four leg parts in this view; found ${tops.length ? tops.map((p) => p.name).join(', ') : 'none'}. Set each limb by itself instead`);
  // Front or hind: by name (frontLeg, hindLeg, legFL, legBR), else by place (a side view faces right).
  const end = (n) => (/front|fore/i.test(n) || /F[LRNF]$/.test(n) ? 'front' : /hind|back|rear/i.test(n) || /[BH][LRNF]$/.test(n) ? 'hind' : null);
  const named = tops.every((p) => end(p.name));
  const byX = tops.slice().sort((a, b) => b.pivot[0] - a.pivot[0]), half = Math.ceil(tops.length / 2);
  const arms = tops.filter((p) => /arm/i.test(p.name)); // arms and legs by name: the arms are the front ones
  const front = named ? tops.filter((p) => end(p.name) === 'front') : arms.length && arms.length < tops.length ? arms : byX.slice(0, half), hind = tops.filter((p) => !front.includes(p));
  const out = {};
  for (const [set, limb] of [[front, 'arm'], [hind, 'leg']]) {
    const taken = new Set();
    for (const p of set) {
      const s = sideOfPart(p.name), want = s === 'near' || s === 'L' ? 'L' : s === 'far' || s === 'R' ? 'R' : null;
      const side = want && !taken.has(want) ? want : taken.has('L') ? 'R' : 'L';
      if (taken.has(side)) continue; // a third leg at one end keeps its own motion
      taken.add(side);
      Object.assign(out, wholeLimb(parts, p.name, `${limb} ${side}`));
    }
  }
  // Anything else that followed a limb would now follow it twice.
  for (const [n, x] of Object.entries(now)) if (x.side && out[n] === undefined) out[n] = '';
  return out;
}

// parts: [{name, parent, pivot}] for the view. Returns part -> {role, side}.
// A body role a part can follow, by name: 'head', 'spine', 'hips', or a
// limb and a side ('arm L', 'forearm R', 'thigh L'...): the person's left is L.
const LIMBS = ['hips', 'spine', 'head', ...['arm', 'forearm', 'hand', 'thigh', 'shin', 'foot'].flatMap((r) => [`${r} L`, `${r} R`])];
const roleOf = (v) => { const m = /^(hips|spine|head|arm|forearm|hand|thigh|shin|foot)(?: ([LR]))?$/.exec(String(v || '').trim()); return m ? { role: m[1], side: m[2] || '' } : null; };
function mapParts(parts, { facing = 'right', map = {} } = {}) {
  const near = facing === 'right' ? 'L' : 'R', far = near === 'L' ? 'R' : 'L';
  const out = {};
  for (const p of parts) {
    // Given: a role ('forearm L'), a joint's name, or nothing (the part keeps its own motion).
    if (map[p.name] !== undefined) { const r = roleOf(map[p.name]); if (r) out[p.name] = r; else if (map[p.name]) out[p.name] = { joint: map[p.name] }; continue; }
    // A view's own prefix (quarter_armL, downRight_sArmN) says nothing about the role.
    const bare = p.name.replace(/^[a-z][A-Za-z0-9]*_(?=.)/, '');
    const role = ROLES.find(([r, , re]) => re.test(bare));
    if (!role) continue;
    const r = role[0];
    if (['hips', 'spine', 'head'].includes(r)) { if (!Object.values(out).some((o) => o.role === r)) out[p.name] = { role: r, side: '' }; continue; }
    const s = sideOfPart(bare);
    const side = s === 'near' ? near : s === 'far' ? far : s;
    if (side) out[p.name] = { role: r, side };
  }
  return out;
}

// ---- angles ------------------------------------------------------------------
// Side plane: up from the skeleton (hips to head, else feet to hips), snapped
// to an axis since exporters differ (Y up in most BVH, Z up from Blender);
// forward from where the hips face. Screen x is forward (mirrored when facing left), screen y down.
const sub3 = (a, b) => a.map((v, d) => v - b[d]);
const dot3 = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross3 = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const unit3 = (v) => { const n = Math.hypot(...v); return n < 1e-9 ? null : v.map((x) => x / n); };
function plane(bvh, roles, f0 = 0, f1 = bvh.frames - 1) {
  const h = roles.hips ?? 0;
  const p = pose(bvh, f0);
  const top = roles.head ?? roles.spine;
  const feet = ['footL', 'footR', 'shinL', 'shinR'].map((k) => roles[k]).filter((v) => v !== undefined);
  const raw = top !== undefined ? sub3(p[top], p[h]) : feet.length ? sub3(p[h], p[feet[0]]) : [0, 1, 0];
  const ax = raw.map(Math.abs).indexOf(Math.max(...raw.map(Math.abs)));
  const up = [0, 0, 0]; up[ax] = Math.sign(raw[ax]) || 1;
  const flat = (v) => sub3(v, up.map((u) => u * dot3(v, up)));
  // Forward is where the body faces (across the hips, turned a quarter),
  // averaged over the span: right for a walk that wanders or goes backwards.
  const L = roles.thighL ?? roles.armL, R = roles.thighR ?? roles.armR;
  let fwd = null;
  if (L !== undefined && R !== undefined) {
    const acc = [0, 0, 0];
    for (let k = 0; k <= 8; k++) { const q = pose(bvh, Math.round(f0 + ((f1 - f0) * k) / 8)); const c = cross3(up, sub3(q[R], q[L])); for (let d = 0; d < 3; d++) acc[d] += c[d]; }
    fwd = unit3(flat(acc));
  }
  if (!fwd) fwd = unit3(flat(sub3(pose(bvh, f1)[h], p[h])));
  if (!fwd) { fwd = [0, 0, 0]; fwd[(ax + 2) % 3] = 1; }
  return { up, fwd };
}
const screen = (v, { up, fwd }, mirror) => [dot3(v, fwd) * (mirror ? -1 : 1), -dot3(v, up)];
// Clockwise angle on screen (y down) that turns `from` onto `to`, in degrees.
const turn = (from, to) => ((Math.atan2(to[1], to[0]) - Math.atan2(from[1], from[0])) * 180) / Math.PI;
const norm = (d) => { d = ((d + 180) % 360 + 360) % 360 - 180; return d; };

// Joint index of a part's bone tip.
function tipOf(bvh, roles, joint, role, side) {
  const want = NEXT[role];
  if (want && roles[want + side] !== undefined) return roles[want + side];
  if (want && roles[want] !== undefined) return roles[want];
  const kid = bvh.joints.findIndex((j) => j.parent === joint);
  return kid >= 0 ? kid : null;
}

// Rest direction of a part on screen: a limb points towards its mapped child
// part's pivot (else down); the torso and head point up.
function restDir(p, parts, mapped) {
  // The torso and head are drawn upright; their pivots don't line up with that.
  if (['spine', 'head', 'hips'].includes(mapped[p.name].role)) return [0, -1];
  const kids = parts.filter((q) => q.parent === p.name && mapped[q.name] && q.pivot);
  const kid = kids.find((q) => mapped[q.name].role === NEXT[mapped[p.name].role]) || kids[0];
  if (kid && p.pivot) { const d = [kid.pivot[0] - p.pivot[0], kid.pivot[1] - p.pivot[1]]; if (Math.hypot(...d) > 0.5) return d; }
  return ['spine', 'head', 'hips'].includes(mapped[p.name].role) ? [0, -1] : [0, 1];
}

// One loop of a walk or run: [f0, f1]. The pose (limbs relative to the hips)
// compared with itself a period later, from starts across the clip (or from
// `start`), each period scored by its best start; the
// shortest period that matches about as well as the best one (a double
// cycle matches too), at starts where the limbs really move.
function findCycle(bvh, roles, { start = null, minSec = 0.4, maxSec = 2.2 } = {}) {
  const keyJ = ['thighL', 'shinL', 'footL', 'thighR', 'shinR', 'footR', 'armL', 'armR', 'forearmL', 'forearmR'].map((k) => roles[k]).filter((v) => v !== undefined);
  if (!keyJ.length) throw new Error('--cycle needs leg joints (LeftUpLeg, LeftLeg, ...)');
  const h = roles.hips ?? 0;
  const step = Math.max(1, Math.round(1 / bvh.frameTime / 60)); // work at about 60 fps
  const rel = [];
  // Each limb relative to the hips, in the hips' own heading (across, up,
  // forward): a walk that curves still repeats.
  const { up } = plane(bvh, roles);
  const L = roles.thighL ?? roles.armL, R = roles.thighR ?? roles.armR;
  const flat = (v) => sub3(v, up.map((u) => u * dot3(v, up)));
  for (let f = 0; f < bvh.frames; f += step) {
    const p = pose(bvh, f);
    const across = L !== undefined && R !== undefined ? unit3(flat(sub3(p[R], p[L]))) : null;
    const fwd = across && cross3(up, across);
    rel.push(keyJ.map((j) => { const v = sub3(p[j], p[h]); return across ? [dot3(v, across), dot3(v, up), dot3(v, fwd)] : v; }));
  }
  const dist = (a, b) => rel[a].reduce((s, v, n) => s + Math.hypot(...sub3(v, rel[b][n])), 0);
  const dt = bvh.frameTime * step, minP = Math.max(2, Math.round(minSec / dt)), maxP = Math.round(maxSec / dt);
  const n = rel.length;
  if (n < minP + 2) throw new Error('--cycle: the clip is too short for a cycle');
  let starts;
  if (start != null) starts = [Math.min(n - minP - 1, Math.round(start / step))];
  else {
    // A start about every 0.1 s.
    const every = Math.max(1, Math.round(0.1 / dt));
    starts = [];
    for (let a = 0; a + minP < n; a += every) starts.push(a);
  }
  // d[a][k]: the pose k steps after start a against a's; reach[a][k]: the most
  // the limbs move within those k steps (standing still: little).
  const D = starts.map((a) => { const d = [0], r = [0]; for (let k = 1; k <= maxP && a + k < n; k++) { d.push(dist(a, a + k)); r.push(Math.max(r[k - 1], d[k])); } return { a, d, r }; });
  const big = Math.max(...D.map((x) => x.r[x.r.length - 1]));
  const errs = [];
  for (let P = minP; P <= maxP; P++) {
    const use = D.filter((x) => x.d.length > P && x.r[P] > big * 0.4);
    if (!use.length) continue;
    // The best start for this period: a steady stretch decides, and a stop
    // or a turn elsewhere in the clip doesn't spoil it.
    const best = use.reduce((b, x) => (x.d[P] / x.r[P] < b.d[P] / b.r[P] ? x : b));
    errs.push({ P, e: best.d[P] / best.r[P], best });
  }
  if (!errs.length) throw new Error('--cycle: the clip is too short for a cycle');
  const min = Math.min(...errs.map((x) => x.e));
  const ok = (i) => errs[i].e <= min * 1.5 + 0.03 && (i === 0 || errs[i].e <= errs[i - 1].e) && (i === errs.length - 1 || errs[i].e <= errs[i + 1].e);
  const P = (errs.find((_, i) => ok(i)) || errs.find((x) => x.e === min)).P;
  // The start (of those tried) whose loop closes best.
  const s0 = errs.find((x) => x.P === P).best.a;
  return [s0 * step, Math.min(bvh.frames - 1, (s0 + P) * step)];
}

// Many captures (CMU's among them) open with the actor's calibration T-pose:
// both upper arms straight out to the sides. The frame where that ends (an
// upper arm 40 degrees or more off level), or 0 when the clip doesn't open with one.
function tposeEnd(bvh, roles) {
  const sh = [roles.armL, roles.armR], el = [roles.forearmL, roles.forearmR];
  if (sh.some((v) => v === undefined) || el.some((v) => v === undefined)) return 0;
  const { up } = plane(bvh, roles);
  if (up[1] !== 1) return 0; // not standing up (BVH is y-up): lying, say, with the arms out
  const tilt = (p, i) => { const v = sub3(p[el[i]], p[sh[i]]), n = Math.hypot(...v); return n > 1e-6 ? Math.abs(dot3(v, up)) / n : 1; };
  const out = (p) => { const a = sub3(p[el[0]], p[el[1]]), b = sub3(p[sh[0]], p[sh[1]]); return Math.hypot(...a) > 1.8 * Math.hypot(...b); };
  const p0 = pose(bvh, 0);
  if (!(tilt(p0, 0) < 0.3 && tilt(p0, 1) < 0.3 && out(p0))) return 0;
  const lim = Math.sin(40 * Math.PI / 180);
  // Also ended when the body leans 40 degrees off upright (lying down with the arms out).
  const top = roles.head ?? roles.spine, h = roles.hips ?? 0;
  const lean = (p) => { if (top === undefined) return 0; const v = sub3(p[top], p[h]), n = Math.hypot(...v); return n > 1e-6 ? 1 - dot3(v, up) / n : 0; };
  const leanLim = 1 - Math.cos(40 * Math.PI / 180);
  for (let f = 1; f < bvh.frames; f++) { const p = pose(bvh, f); if (tilt(p, 0) > lim || tilt(p, 1) > lim || lean(p) > leanLim) return f; }
  return 0; // T-pose throughout: keep it
}

// The keys. parts: the view's parts [{name, parent, pivot}]. Returns
// {map, keys: {part: {rot?, y?}}, frames, travel, scale, notes}.
// front: onto a front view (the actor seen face on, its left side on the rig's
// L parts, screen left): sideways moves such as a wave or a cartwheel show.
function retarget(bvh, parts, { facing = 'right', map = {}, from = null, to = null, cycle = false, frames = null, loop = true, every = 2, front = false } = {}) {
  const roles = bvhRoles(bvh);
  const named = Object.fromEntries(bvh.joints.map((j, n) => [j.name, n]));
  const mapped = mapParts(parts, { facing, map });
  // Resolve each part's joint.
  const use = {};
  for (const [part, m] of Object.entries(mapped)) {
    const j = m.joint !== undefined ? named[m.joint] : roles[m.role + (m.side || '')] ?? roles[m.role];
    if (j === undefined) continue;
    const role = m.role || (ROLES.find(([, re]) => re.test(bvh.joints[j].name)) || ['thigh'])[0];
    use[part] = { joint: j, role, side: m.side ?? sideOfJoint(bvh.joints[j].name) };
  }
  if (!Object.keys(use).length) throw new Error('no part matched a joint: name the side view\'s parts like sLegN/sShinN/sArmF, or pass --map \'{"part":"Joint"}\'');
  const mirror = !front && facing === 'left';
  // Frame span: one loop found (from --from if given), or --from/--to.
  let f0 = Math.max(0, Math.round((from || 0) / bvh.frameTime));
  let f1 = to != null ? Math.min(bvh.frames - 1, Math.round(to / bvh.frameTime)) : bvh.frames - 1;
  if (cycle) [f0, f1] = findCycle(bvh, roles, { start: from != null ? f0 : null });
  // No --from: start after an opening T-pose.
  let tpose = 0;
  if (!cycle && from == null) { tpose = tposeEnd(bvh, roles); if (tpose && tpose < f1) f0 = tpose; else tpose = 0; }
  const side = plane(bvh, roles, f0, f1);
  // Front: screen x runs to the actor's right (its left side lands on the L parts, screen left).
  const fwd = front ? { up: side.up, fwd: cross3(side.fwd, side.up) } : side;
  if (f1 <= f0) throw new Error('--from/--to: an empty span');
  const seconds = (f1 - f0) * bvh.frameTime;
  const N = frames || Math.max(2, Math.round(seconds * 60));
  // Scale: rig leg (thigh pivot to shin pivot) over the actor's thigh.
  const p0 = pose(bvh, f0);
  let scale = null;
  const thigh = Object.entries(use).find(([, u]) => u.role === 'thigh');
  if (thigh) {
    const p = parts.find((q) => q.name === thigh[0]);
    const kid = parts.find((q) => q.parent === thigh[0] && q.pivot);
    const tip = tipOf(bvh, roles, thigh[1].joint, 'thigh', thigh[1].side);
    if (p && kid && tip != null) {
      const rigLen = Math.hypot(kid.pivot[0] - p.pivot[0], kid.pivot[1] - p.pivot[1]);
      const actor = Math.hypot(...p0[tip].map((v, d) => v - p0[thigh[1].joint][d]));
      if (rigLen > 0.5 && actor > 1e-6) scale = rigLen / actor;
    }
  }
  // Ancestors: the nearest mapped part above each mapped part.
  const byName = Object.fromEntries(parts.map((p) => [p.name, p]));
  const above = (name) => { let q = byName[name] && byName[name].parent; while (q && !use[q]) q = byName[q] && byName[q].parent; return q || null; };
  const rest = Object.fromEntries(Object.keys(use).map((n) => [n, restDir(byName[n] || { name: n }, parts, Object.fromEntries(Object.entries(use).map(([k, v]) => [k, { role: v.role }])))]));
  // Sample.
  const keyAt = [];
  for (let k = 0; k <= N; k += every) keyAt.push(k);
  if (keyAt[keyAt.length - 1] !== N) keyAt.push(N);
  const series = Object.fromEntries(Object.keys(use).map((n) => [n, []]));
  const hipY = [], hipF = [];
  // The ankles (shin tips), for walks done in place: the planted foot slides back.
  const ankles = ['L', 'R'].map((sd) => { const sh = roles['shin' + sd]; return sh === undefined ? null : tipOf(bvh, roles, sh, 'shin', sd); }).filter((v) => v != null);
  const ankH = [], ankF = [];
  for (const k of keyAt) {
    const f = f0 + (k / N) * (f1 - f0);
    const fa = Math.floor(f), fb = Math.min(fa + 1, bvh.frames - 1), w = f - fa;
    const pa = pose(bvh, fa), pb = pose(bvh, fb);
    const P = pa.map((v, n) => v.map((x, d) => x + (pb[n][d] - x) * w));
    const glob = {};
    for (const [n, u] of Object.entries(use)) {
      const tip = tipOf(bvh, roles, u.joint, u.role, u.side);
      if (tip == null) { glob[n] = 0; continue; }
      // The torso is one part from the hips up: its lean is hips to head, not
      // from the spine joint the role names (a chest, in 100STYLE).
      const base = u.role === 'spine' && roles.hips !== undefined ? roles.hips : u.joint;
      const d = screen(P[tip].map((v, i) => v - P[base][i]), fwd, mirror);
      glob[n] = Math.hypot(...d) < 1e-6 ? null : norm(turn(rest[n], d));
    }
    for (const n of Object.keys(use)) {
      const up = above(n);
      // The hips part only bobs (its lean isn't keyed), so nothing under it subtracts one.
      const g = glob[n] ?? 0, pg = up && use[up].role !== 'hips' ? glob[up] ?? 0 : 0;
      series[n].push(norm(g - pg));
    }
    const h = roles.hips ?? 0;
    hipY.push(dot3(P[h], fwd.up));
    hipF.push(screen(P[h], fwd, false)[0]);
    ankH.push(ankles.map((a) => dot3(P[a], fwd.up)));
    ankF.push(ankles.map((a) => screen(P[a], fwd, false)[0]));
  }
  // Unwrap angles so keys don't spin the long way round.
  for (const s of Object.values(series)) for (let i = 1; i < s.length; i++) { while (s[i] - s[i - 1] > 180) s[i] -= 360; while (s[i] - s[i - 1] < -180) s[i] += 360; }
  const keys = {};
  const r1 = (v) => Math.round(v * 10) / 10;
  for (const [n, s] of Object.entries(series)) {
    if (use[n].role === 'hips') continue;
    const vals = loop ? s.map((v, i) => v + ((s[0] - s[s.length - 1]) * i) / (s.length - 1)) : s;
    keys[n] = { rot: keyAt.map((k, i) => ({ t: +(k / N).toFixed(4), v: r1(vals[i]), ease: 'linear' })) };
  }
  // Bob: the hips' height about its mean, on the hips part.
  const hipsPart = Object.keys(use).find((n) => use[n].role === 'hips');
  if (hipsPart && scale) {
    const mean = hipY.reduce((a, b) => a + b, 0) / hipY.length;
    const ys = hipY.map((v) => (v - mean) * scale);
    const vals = loop ? ys.map((v, i) => v + ((ys[0] - ys[ys.length - 1]) * i) / (ys.length - 1)) : ys;
    keys[hipsPart] = { y: keyAt.map((k, i) => ({ t: +(k / N).toFixed(4), v: r1(vals[i]), ease: 'linear' })) };
    // Front: the hips' sideways moves too, from where they start (a cartwheel travels).
    if (front) {
      const xs = hipF.map((v) => (v - hipF[0]) * scale);
      const xv = loop ? xs.map((v, i) => v - (xs[xs.length - 1] * i) / (xs.length - 1)) : xs;
      if (Math.max(...xv.map(Math.abs)) > 0.5) keys[hipsPart].x = keyAt.map((k, i) => ({ t: +(k / N).toFixed(4), v: r1(xv[i]), ease: 'linear' }));
    }
  }
  // Travel (the state's ground) is forward, which a front view doesn't show.
  let travel = scale && !front ? Math.abs(hipF[hipF.length - 1] - hipF[0]) * scale : null;
  // Done in place (a treadmill walk, as stick animators make them): the ground is
  // how far the planted (lower) foot slides back over the loop.
  let inPlace = false;
  if (travel != null && loop && ankles.length === 2 && travel < 1) {
    // The lower foot's speed back, frame to frame; its median (foot changes and
    // lifts are the outliers) times the loop is the ground's travel.
    const v = [];
    for (let i = 1; i < ankF.length; i++) { const k = ankH[i][0] <= ankH[i][1] ? 0 : 1; v.push(ankF[i - 1][k] - ankF[i][k]); }
    // Only frames where it moves back count (in a run's flight both feet swing forward).
    const back = v.filter((x) => x > 0).sort((a, b) => a - b);
    const slide = back.length ? back[Math.floor(back.length / 2)] * v.length : 0;
    if (Math.abs(slide) * scale > 1) { travel = Math.abs(slide) * scale; inPlace = true; }
  }
  const notes = [];
  const skipped = parts.filter((p) => !use[p.name] && ROLES.some(([, , re]) => re.test(p.name))).map((p) => p.name);
  if (skipped.length) notes.push(`no joint for ${skipped.join(', ')} (--map '{"part":"Joint"}' names one)`);
  if (inPlace) notes.push(`done in place: the planted foot slides ${travel.toFixed(1)} rig units per loop, used as the ground`);
  if (tpose) notes.push(`skipped the opening T-pose (${(tpose * bvh.frameTime).toFixed(2)}s); --from 0 keeps it`);
  if (!scale) notes.push('no thigh with a child part to measure leg length: the hips bob and travel are left out');
  return {
    map: Object.fromEntries(Object.entries(use).map(([n, u]) => [n, bvh.joints[u.joint].name])),
    keys, frames: N, seconds: +seconds.toFixed(3), span: [+(f0 * bvh.frameTime).toFixed(3), +(f1 * bvh.frameTime).toFixed(3)],
    travel: travel != null ? +travel.toFixed(1) : null, scale: scale != null ? +scale.toFixed(4) : null, notes,
  };
}

// ---- FBX through Blender -------------------------------------------------------
function findBlender() {
  const cands = [process.env.BLENDER, '/Applications/Blender.app/Contents/MacOS/Blender', 'blender', 'C:\\Program Files\\Blender Foundation\\Blender\\blender.exe'].filter(Boolean);
  for (const c of cands) {
    const r = spawnSync(c, ['--version'], { encoding: 'utf8', timeout: 30000 });
    if (r.status === 0 && /Blender/.test(r.stdout)) return c;
  }
  return null;
}
// FBX (or glTF/GLB, DAE) -> BVH with the user's Blender, run headless with no
// add-ons or user settings. Returns the BVH's path.
function toBvh(file, outDir) {
  const blender = findBlender();
  if (!blender) throw new Error(`${path.basename(file)}: reading ${path.extname(file)} needs Blender (free, blender.org); install it or set BLENDER to its path, or export the clip as BVH yourself`);
  const out = path.join(outDir, path.basename(file).replace(/\.[^.]+$/, '') + '.bvh');
  const ext = path.extname(file).toLowerCase();
  const imp = { '.fbx': 'bpy.ops.import_scene.fbx(filepath=src)', '.glb': 'bpy.ops.import_scene.gltf(filepath=src)', '.gltf': 'bpy.ops.import_scene.gltf(filepath=src)', '.dae': 'bpy.ops.wm.collada_import(filepath=src)' }[ext];
  if (!imp) throw new Error(`${ext}: give a .bvh, .fbx, .glb/.gltf or .dae`);
  const py = [
    'import bpy, sys',
    'src, dst = sys.argv[sys.argv.index("--") + 1:][:2]',
    'bpy.ops.wm.read_factory_settings(use_empty=True)',
    imp,
    'arms = [o for o in bpy.context.scene.objects if o.type == "ARMATURE"]',
    'assert arms, "no armature in the file"',
    'a = max(arms, key=lambda o: len(o.data.bones))',
    'bpy.context.view_layer.objects.active = a',
    'a.select_set(True)',
    'act = a.animation_data and a.animation_data.action',
    'f0, f1 = (int(act.frame_range[0]), int(act.frame_range[1])) if act else (bpy.context.scene.frame_start, bpy.context.scene.frame_end)',
    'bpy.ops.export_anim.bvh(filepath=dst, frame_start=f0, frame_end=f1, root_transform_only=False)',
  ].join('\n');
  const r = spawnSync(blender, ['-b', '--factory-startup', '--python-expr', py, '--', path.resolve(file), out], { encoding: 'utf8', timeout: 300000 });
  if (r.status !== 0 || !fs.existsSync(out)) throw new Error(`Blender couldn't convert ${path.basename(file)}: ${((r.stderr || '') + (r.stdout || '')).split('\n').filter((l) => /Error|assert/i.test(l)).slice(-3).join(' ') || 'no BVH written'}`);
  return out;
}

// Stick Nodes files (.nodemc movie clips, .stknds projects, .nodes figures): a
// 2D figure as a skeleton of positions (stickfile.mjs). opts: {drawn: 'side'|'front', clip, figure}.
const STICK = /\.(nodemc|stknds|nodes)$/i;
function loadStick(file, { drawn = 'side', clip = null, figure = null } = {}) {
  const args = [path.join(__dirname, 'stickfile.mjs'), file, '--drawn', drawn, ...(clip != null ? ['--clip', String(clip)] : []), ...(figure != null ? ['--figure', String(figure)] : [])];
  const r = spawnSync(process.execPath, args, { encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 });
  if (r.status !== 0) throw new Error((r.stderr || r.stdout || 'stickfile failed').trim().replace(/^stickfile: /, `${path.basename(file)}: `));
  const j = JSON.parse(r.stdout);
  return { joints: j.joints.map((x) => ({ ...x, offset: [0, 0, 0], channels: [] })), positions: j.positions, frames: j.frames, frameTime: j.frameTime, stick: { name: j.name, format: j.format, facing: j.facing, drawn: j.drawn, body: j.body, notes: j.notes } };
}

// Which view shows a clip best: 'side' when the hands, feet and hips move mostly
// forward and back (walks, runs, kicks, bows), 'front' when they move mostly
// sideways (a wave, jumping jacks, a cartwheel, a side step). -> {view, why, ratio}
function detectView(bvh, { from = null, to = null } = {}) {
  // A camera take: the way the person faces the camera (the picture is the
  // front view; its depth is a guess).
  if (bvh.take && bvh.take.facing != null) {
    const f = bvh.take.facing;
    return f >= 0.6 ? { view: 'front', why: 'the person faces the camera', ratio: null } : { view: 'side', why: 'the person is side on to the camera', ratio: null };
  }
  if (bvh.stick) return bvh.stick.drawn === 'front' ? { view: 'front', why: 'a figure drawn face on', ratio: null } : { view: 'side', why: 'a figure drawn side on', ratio: null };
  const roles = bvhRoles(bvh);
  let f0 = Math.max(0, Math.round((from || 0) / bvh.frameTime));
  const f1 = to != null ? Math.min(bvh.frames - 1, Math.round(to / bvh.frameTime)) : bvh.frames - 1;
  if (from == null) { const t = tposeEnd(bvh, roles); if (t && t < f1) f0 = t; }
  const { up, fwd } = plane(bvh, roles, f0, f1);
  const lat = cross3(fwd, up);
  const h = roles.hips ?? 0;
  const ends = ['handL', 'handR', 'footL', 'footR'].map((k) => roles[k] ?? roles[{ handL: 'forearmL', handR: 'forearmR', footL: 'shinL', footR: 'shinR' }[k]]).filter((v) => v !== undefined);
  // The spread of each end around its own mean, along forward and sideways.
  const N = Math.min(120, f1 - f0 + 1);
  const acc = ends.map(() => ({ f: [], l: [] }));
  const hip = { f: [], l: [] };
  for (let k = 0; k < N; k++) {
    const p = pose(bvh, Math.round(f0 + ((f1 - f0) * k) / Math.max(1, N - 1)));
    hip.f.push(dot3(p[h], fwd)); hip.l.push(dot3(p[h], lat));
    ends.forEach((j, i) => { const v = sub3(p[j], p[h]); acc[i].f.push(dot3(v, fwd)); acc[i].l.push(dot3(v, lat)); });
  }
  const sd = (a) => { const m = a.reduce((x, y) => x + y, 0) / (a.length || 1); return Math.sqrt(a.reduce((x, y) => x + (y - m) ** 2, 0) / (a.length || 1)); };
  const span = (a) => Math.max(...a) - Math.min(...a);
  let F = 0, Lt = 0;
  for (const e of acc) { F += sd(e.f); Lt += sd(e.l); }
  // Travel counts too: a side step or cartwheel goes sideways, a walk forward.
  F += span(hip.f) * 0.5; Lt += span(hip.l) * 0.5;
  const ratio = +(Lt / (F || 1e-9)).toFixed(2);
  return ratio > 1.15
    ? { view: 'front', why: `it moves ${ratio}× as much sideways as forward and back`, ratio }
    : { view: 'side', why: ratio < 0.87 ? `it moves ${+(1 / ratio).toFixed(2)}× as much forward and back as sideways` : 'it moves about as much each way; the side view shows travel', ratio };
}

function load(file, tmpDir, opts = {}) {
  // A take captured from a camera (the studio's Capture): tracked joints, and the face.
  if (require('./posetake').RE.test(file)) { const T = require('./posetake'); return T.skeleton(T.read(file)); }
  if (STICK.test(file)) return loadStick(file, opts);
  const f = /\.bvh$/i.test(file) ? file : toBvh(file, tmpDir);
  return parse(fs.readFileSync(f, 'utf8'));
}

module.exports = { WHOLE, SETUPS, chainOf, wholeLimb, setupLimbs, tipOf, LIMBS, roleOf, parse, pose, detectView, bvhRoles, mapParts, retarget, findCycle, tposeEnd, findBlender, toBvh, load, loadStick, STICK };
