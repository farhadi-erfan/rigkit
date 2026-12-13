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
  // A bone's tip when the next joint isn't named: its first child (or end site).
  return out;
}

// parts: [{name, parent, pivot}] for the view. Returns part -> {role, side}.
function mapParts(parts, { facing = 'right', map = {} } = {}) {
  const near = facing === 'right' ? 'L' : 'R', far = near === 'L' ? 'R' : 'L';
  const out = {};
  for (const p of parts) {
    if (map[p.name] !== undefined) { if (map[p.name]) out[p.name] = { joint: map[p.name] }; continue; }
    const role = ROLES.find(([r, , re]) => re.test(p.name));
    if (!role) continue;
    const r = role[0];
    if (['hips', 'spine', 'head'].includes(r)) { if (!Object.values(out).some((o) => o.role === r)) out[p.name] = { role: r, side: '' }; continue; }
    const s = sideOfPart(p.name);
    const side = s === 'near' ? near : s === 'far' ? far : s;
    if (side) out[p.name] = { role: r, side };
  }
  return out;
}

// ---- angles ------------------------------------------------------------------
// Side plane: up from the skeleton (hips to head, else feet to hips), snapped
// to an axis since exporters differ (Y up in most BVH, Z up from Blender);
// forward from the hips' travel over the clip, else across the hips turned a
// quarter. Screen x is forward (mirrored when facing left), screen y down.
const sub3 = (a, b) => a.map((v, d) => v - b[d]);
const dot3 = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross3 = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const unit3 = (v) => { const n = Math.hypot(...v); return n < 1e-9 ? null : v.map((x) => x / n); };
function plane(bvh, roles) {
  const h = roles.hips ?? 0;
  const p = pose(bvh, 0);
  const top = roles.head ?? roles.spine;
  const feet = ['footL', 'footR', 'shinL', 'shinR'].map((k) => roles[k]).filter((v) => v !== undefined);
  let up = top !== undefined ? sub3(p[top], p[h]) : feet.length ? sub3(p[h], p[feet[0]]) : [0, 1, 0];
  const ax = up.map(Math.abs).indexOf(Math.max(...up.map(Math.abs)));
  up = [0, 0, 0]; up[ax] = Math.sign((top !== undefined ? sub3(p[top], p[h]) : feet.length ? sub3(p[h], p[feet[0]]) : [0, 1, 0])[ax]) || 1;
  const flat = (v) => sub3(v, up.map((u) => u * dot3(v, up)));
  let fwd = unit3(flat(sub3(pose(bvh, bvh.frames - 1)[h], p[h])));
  if (!fwd || Math.hypot(...flat(sub3(pose(bvh, bvh.frames - 1)[h], p[h]))) < 1e-3 * Math.max(1, Math.hypot(...sub3(p[top ?? h], p[h])))) {
    const L = roles.thighL ?? roles.armL, R = roles.thighR ?? roles.armR;
    fwd = L !== undefined && R !== undefined ? unit3(flat(cross3(up, sub3(p[R], p[L])))) : null;
    if (!fwd) { fwd = [0, 0, 0]; fwd[(ax + 2) % 3] = 1; }
  }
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

// Find the frame after `start` (at least minSec later) whose pose is closest
// to start's: one cycle of a walk or run.
function findCycle(bvh, roles, start = 0, minSec = 0.4) {
  const keyJ = ['thighL', 'shinL', 'footL', 'thighR', 'shinR', 'footR', 'armL', 'armR'].map((k) => roles[k]).filter((v) => v !== undefined);
  if (!keyJ.length) throw new Error('--cycle needs leg joints (LeftUpLeg, LeftLeg, ...)');
  const h = roles.hips ?? 0;
  const rel = (f) => { const p = pose(bvh, f); return keyJ.map((j) => p[j].map((v, d) => v - p[h][d])); };
  const a = rel(start);
  const from = start + Math.max(2, Math.round(minSec / bvh.frameTime));
  const errs = [];
  for (let f = from; f < Math.min(bvh.frames, start + Math.round(3 / bvh.frameTime)); f++) {
    const b = rel(f);
    errs.push({ f, e: a.reduce((s, v, n) => s + Math.hypot(...v.map((x, d) => x - b[n][d])), 0) });
  }
  if (!errs.length) throw new Error('--cycle: the clip is too short for a cycle');
  // The first cycle, not a later one that matches a hair better: the earliest
  // local minimum within a few percent of the best.
  const min = Math.min(...errs.map((x) => x.e)), mean = errs.reduce((s, x) => s + x.e, 0) / errs.length;
  const ok = (i) => errs[i].e <= min + 0.05 * mean && (i === 0 || errs[i].e <= errs[i - 1].e) && (i === errs.length - 1 || errs[i].e <= errs[i + 1].e);
  for (let i = 0; i < errs.length; i++) if (ok(i)) return errs[i].f;
  return errs.find((x) => x.e === min).f;
}

// The keys. parts: the view's parts [{name, parent, pivot}]. Returns
// {map, keys: {part: {rot?, y?}}, frames, travel, scale, notes}.
function retarget(bvh, parts, { facing = 'right', map = {}, from = 0, to = null, cycle = false, frames = null, loop = true, every = 2 } = {}) {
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
  const mirror = facing === 'left';
  const fwd = plane(bvh, roles);
  // Frame span.
  const f0 = Math.max(0, Math.round(from / bvh.frameTime));
  const f1 = cycle ? findCycle(bvh, roles, f0) : to != null ? Math.min(bvh.frames - 1, Math.round(to / bvh.frameTime)) : bvh.frames - 1;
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
  for (const k of keyAt) {
    const f = f0 + (k / N) * (f1 - f0);
    const fa = Math.floor(f), fb = Math.min(fa + 1, bvh.frames - 1), w = f - fa;
    const pa = pose(bvh, fa), pb = pose(bvh, fb);
    const P = pa.map((v, n) => v.map((x, d) => x + (pb[n][d] - x) * w));
    const glob = {};
    for (const [n, u] of Object.entries(use)) {
      const tip = tipOf(bvh, roles, u.joint, u.role, u.side);
      if (tip == null) { glob[n] = 0; continue; }
      const d = screen(P[tip].map((v, i) => v - P[u.joint][i]), fwd, mirror);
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
  }
  const travel = scale ? Math.abs(hipF[hipF.length - 1] - hipF[0]) * scale : null;
  const notes = [];
  const skipped = parts.filter((p) => !use[p.name] && ROLES.some(([, , re]) => re.test(p.name))).map((p) => p.name);
  if (skipped.length) notes.push(`no joint for ${skipped.join(', ')} (--map '{"part":"Joint"}' names one)`);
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

function load(file, tmpDir) {
  const f = /\.bvh$/i.test(file) ? file : toBvh(file, tmpDir);
  return parse(fs.readFileSync(f, 'utf8'));
}

module.exports = { parse, pose, bvhRoles, mapParts, retarget, findCycle, findBlender, toBvh, load };
