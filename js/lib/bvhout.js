// A character's animation as BVH, for 3D tools (Blender, MotionBuilder, game
// engines): the reverse of rigkit's BVH import (mocap.js).
//
// One view of the rig becomes the skeleton: each part is a joint at its pivot,
// in rig units, x to the right and y up (the rig's y is down), z towards the
// viewer, with the origin where its feet meet the ground. A part's turn in the picture plane is a turn about z. Parts with a
// body role get the usual skeleton names (Hips, Spine, Head, LeftArm,
// LeftForeArm, LeftHand, LeftUpLeg, LeftLeg, LeftFoot), so retargeting in
// those tools finds them; the rest keep their keys. The root joint is the
// view itself, carrying the whole figure's moves.
//
// What BVH can't hold is listed, not dropped silently: squash and stretch
// (sx, sy), fades (opacity) and expression swaps.
'use strict';

const FPS = 60;
const DEPTH = -1; // the person's right towards the viewer, as BVH's axes have it for a figure facing +x
const NAMES = { hips: 'Hips', spine: 'Spine', head: 'Head', arm: 'Arm', forearm: 'ForeArm', hand: 'Hand', thigh: 'UpLeg', shin: 'Leg', foot: 'Foot' };
const SIDE = { L: 'Left', R: 'Right' };
const r4 = (v) => { const x = Math.round(v * 10000) / 10000; return Object.is(x, -0) ? 0 : x; };

// -> {text, view, frames, joints: [{name, part}], dropped: [{part, channel}]}
function exportBvh(cfg, ch, state, { view = null } = {}) {
  const C = require('./config'), S = require('./states'), SV = require('./svg');
  const rig = C.readRig(ch), setup = C.setupFor(cfg, ch);
  if (!setup.states[state]) throw new Error(`${ch.name} has no animation "${state}" (rigkit anim ${ch.name} states)`);
  const res = S.resolve(rig, setup, ch.options || {});
  const st = res.states.find((s) => s.name === state);
  const views = Object.keys(rig.views || {});
  view = view || st.view || views[0];
  if (!rig.views[view]) throw new Error(`${ch.name} has no view "${view}" (it has ${views.join(', ')})`);
  const frames = Math.max(1, st.entry.frames || 60);
  const loop = !!st.entry.loop;
  const pose = st.pose || {};
  const rootMoves = { ...((st.entry.parts || {})[view] || {}) };
  delete rootMoves.opacity;

  // Body roles, for the joint names.
  let roles = {};
  try { roles = require('./cli').rolesOf(ch).byName; } catch (e) { /* no roles: keys only */ }
  const used = new Set();
  const nameOf = (part) => {
    const r = roles[part];
    let n = part;
    if (r && r.view === view) { const [role, side] = r.key.split('|'); n = `${side ? SIDE[side] : ''}${NAMES[role] || role}`; }
    n = n.replace(/[^\w-]/g, '_');
    let m = n, i = 2;
    while (used.has(m)) m = `${n}_${i++}`;
    used.add(m);
    return m;
  };

  // The skeleton: the view as the root, then its parts.
  const joints = [], dropped = [];
  const moves = (part) => { const c = pose[part] || {}; return ['x', 'y'].some((k) => c[k] !== undefined && c[k] !== 0); };
  const make = (node, parentPivot) => {
    const pivot = node.pivot || [0, 0];
    // Limbs start a little apart in depth, apart by side (left and right, as BVH's axes place them), so a 3D tool sees which way the figure faces.
    const r = roles[node.name] && roles[node.name].view === view ? roles[node.name].key.split('|') : null;
    const z = r && (r[0] === 'arm' || r[0] === 'thigh') && r[1] ? (r[1] === 'L' ? DEPTH : -DEPTH) * Math.max(1, ((rig.box || [20])[0]) * 0.05) : 0;
    const j = { name: nameOf(node.name), part: node.name, offset: [pivot[0] - parentPivot[0], -(pivot[1] - parentPivot[1]), z], pos: moves(node.name), children: [] };
    joints.push(j);
    for (const c of node.children || []) if (c.kind === 'part') j.children.push(make(c, pivot));
    // An end joint reaches the far end of its own drawing, so tools see the bone's length and direction.
    if (!j.children.length) {
      let far = null, best = 0;
      const pts = (o) => { if (Array.isArray(o) && o.length === 2 && o.every((v) => typeof v === 'number')) { const d = Math.hypot(o[0] - pivot[0], o[1] - pivot[1]); if (d > best) { best = d; far = o; } } else if (o && typeof o === 'object') for (const v of Object.values(o)) pts(v); };
      for (const c of node.children || []) if (c.kind !== 'part') pts(c);
      // Limbs rest pointing down and the torso and head up, as rigkit's import reads them; other parts towards their far end.
      const role = roles[node.name] && roles[node.name].view === view ? roles[node.name].key.split('|')[0] : null;
      if (far) j.tip = !role ? [far[0] - pivot[0], -(far[1] - pivot[1]), 0] : ['spine', 'head', 'hips'].includes(role) ? [0, best, 0] : [0, -best, 0];
    }
    return j;
  };
  used.add('Root');
  const root = { name: 'Root', part: view, offset: [0, 0, 0], pos: true, root: true, children: [] };
  joints.unshift(root);
  const top = rig.views[view];
  const kids = top.kind === 'part' ? [top] : (top.children || []).filter((c) => c.kind === 'part');
  // The root stands where the character's feet meet the ground (the rig's
  // feet point, else the bottom middle of its box), so it stands on y = 0.
  const ground = rig.feet || [((rig.box || [0, 0])[0]) / 2, (rig.box || [0, 0])[1]];
  for (const k of kids) root.children.push(make(k, ground));

  // Channels BVH can't carry.
  for (const [part, chans] of Object.entries(pose)) {
    if (!joints.some((j) => j.part === part) && part !== view) continue;
    for (const c of Object.keys(chans)) if (['sx', 'sy'].includes(c) || (c === 'opacity' && part !== view && typeof chans[c] !== 'number')) dropped.push({ part, channel: c });
  }

  // HIERARCHY
  const lines = ['HIERARCHY'];
  const emit = (j, depth) => {
    const pad = '  '.repeat(depth);
    lines.push(`${pad}${j.root ? 'ROOT' : 'JOINT'} ${j.name}`, `${pad}{`, `${pad}  OFFSET ${j.offset.map(r4).join(' ')}`);
    lines.push(`${pad}  CHANNELS ${j.pos ? '6 Xposition Yposition Zposition Zrotation Xrotation Yrotation' : '3 Zrotation Xrotation Yrotation'}`);
    if (j.children.length) for (const c of j.children) emit(c, depth + 1);
    else lines.push(`${pad}  End Site`, `${pad}  {`, `${pad}    OFFSET ${(j.tip || [0, 0, 0]).map(r4).join(' ')}`, `${pad}  }`);
    lines.push(`${pad}}`);
  };
  emit(root, 0);

  // MOTION: frame f at t = f / frames (a loop's last frame is its first again).
  const count = loop ? frames : frames + 1;
  const order = [];
  const walk = (j) => { order.push(j); j.children.forEach(walk); };
  walk(root);
  lines.push('MOTION', `Frames: ${count}`, `Frame Time: ${r4(1 / FPS)}`);
  for (let f = 0; f < count; f++) {
    const t = f / frames, row = [];
    for (const j of order) {
      const c = j.root ? rootMoves : pose[j.part] || {};
      const at = (k) => (c[k] === undefined ? 0 : SV.valueAt(c[k], t, frames));
      if (j.pos) row.push(r4(j.offset[0] + at('x')), r4(j.offset[1] - at('y')), r4(j.offset[2]));
      row.push(r4(-at('rot')), 0, 0);
    }
    lines.push(row.join(' '));
  }
  return { text: lines.join('\n') + '\n', view, frames: count, joints: joints.map((j) => ({ name: j.name, part: j.part })), dropped };
}

module.exports = { exportBvh, FPS };
