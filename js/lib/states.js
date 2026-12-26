// Resolves a project's animation setup (states, poses, switches, inputs) for
// one character into complete poses, the one source both outputs are built
// from: the Rive file (rive.js) and the animated SVG (svg.js).
//
// A pose is {partName: {channel: value}}. Channels: rot (degrees, clockwise),
// x, y (offsets from rest, rig units), sx, sy (scale), opacity, and k:<key>
// (how much of a dynamic layer's key shape shows, 0..1: shapekeys.js). A value is a
// number (held) or keys from motion.js (swing, keys, repeat).
'use strict';

const REST = { rot: 0, x: 0, y: 0, sx: 1, sy: 1, opacity: 1 };

// The character's parts: name -> {pivot, opacity}, from the rig tree, plus the
// view wrappers rigkit adds round each view (<view>, and <view>Flip, which
// mirrors the view about the box's centre line).
function partsOf(rig) {
  const out = {};
  const walk = (n) => {
    if (n.kind !== 'part') return;
    if (out[n.name]) throw new Error(`${rig.name}: part "${n.name}" appears twice`);
    out[n.name] = { pivot: n.pivot, opacity: n.opacity == null ? 1 : n.opacity, ...(n.follows ? { follows: n.follows } : {}) };
    n.children.forEach(walk);
  };
  const views = Object.keys(rig.views);
  views.forEach((v, i) => {
    out[v] = { pivot: [0, 0], opacity: i === 0 ? 1 : 0 };
    out[`${v}Flip`] = { pivot: [rig.box[0] / 2, 0], opacity: 1 };
    walk(rig.views[v]);
  });
  // Masks are moved by their holding part; nothing else to record.
  return out;
}

// The tree with the view wrappers in place: [front, side, ...] top-level parts.
function treeOf(rig) {
  const views = Object.keys(rig.views);
  return views.map((v, i) => ({
    kind: 'part',
    name: v,
    pivot: [0, 0],
    opacity: i === 0 ? 1 : 0,
    children: [{ kind: 'part', name: `${v}Flip`, pivot: [rig.box[0] / 2, 0], children: [rig.views[v]] }],
  }));
}

const call = (v, opts) => (typeof v === 'function' ? v(opts) : v);

// setup: the project config's animation part (see config.js):
//   states:   {name: {view?, <switch>?: option}}, in order (the order is the
//             number the `state` input takes - add new states at the end)
//   poses:    (opts) => {state: {frames, loop, parts}}, frames at 60 fps
//   switches: {name: {default, options: {option: [part names]}}}
//             A state shows one option, or keys them over time:
//             {mouth: 'open'} or {mouth: [{t: 0, v: 'smile'}, {t: 0.5, v: 'open'}]}
//             (t 0..1; each holds until the next). With "turn" (hands.js) a
//             state that picks none shows the side a limb's way gives.
//   inputs:   (opts) => {name: {type, default, blend? | toggle? | views?}}
//             views: [{view, mirror?}, ...] makes a number input that picks
//             the view (input value = index), whatever the state; states
//             then leave the view alone (their `view` is ignored). For
//             characters seen from several sides (top-down: down, up, side).
// opts: the character's `options` from the config.
function resolve(rig, setup, opts = {}) {
  const parts = partsOf(rig);
  const names = Object.keys(setup.states);
  const table = call(setup.poses, opts);
  const views = Object.keys(rig.views);
  // View kinds (viewkinds.js): a state asking for a view the character doesn't
  // have plays on a stand-in, its keys renamed into that view's parts.
  const VK = require('./viewkinds');
  const kinds = setup.viewKinds || {};
  const naming = VK.namingOf(rig);
  const inView = (part, v) => (parts[part] ? part : VK.native(part, naming) ? null : VK.translate(part, v, naming, parts));
  // Expression options name the default views' parts: add the same parts in extra front-like views (quarter_mSmile).
  const switches = {};
  for (const [sw, def] of Object.entries(setup.switches || {})) {
    const options = {};
    for (const [o, list] of Object.entries(def.options || {})) {
      const all = new Set(list);
      for (const p of list) for (const v of views) { if (!naming[v] || naming[v].side || !naming[v].prefix || VK.S2F[p]) continue; const t = naming[v].prefix + p; if (parts[t]) all.add(t); }
      options[o] = [...all];
    }
    switches[sw] = { ...def, options };
  }
  const inputs = call(setup.inputs || {}, opts);
  // An input that picks the view names views by kind as much as by name (a
  // preset's facing says down, up, side): each choice goes to the character's
  // view of that name, else of that kind.
  for (const [name, d] of Object.entries(inputs)) {
    if (!d || !d.views) continue;
    const vs = d.views.map((v) => {
      if (views.includes(v.view)) return v;
      const k = VK.KINDS.includes(v.view) ? v.view : VK.kindOf(v.view, kinds);
      const byKind = views.find((x) => VK.kindOf(x, kinds) === k);
      if (!byKind) throw new Error(`input ${name}: ${rig.name} has no view "${v.view}"`);
      return { ...v, view: byKind };
    });
    inputs[name] = { ...d, views: vs };
  }
  const viewInputs = Object.entries(inputs).filter(([, d]) => d.views);
  if (viewInputs.length > 1) throw new Error('only one input can pick the view');
  const viewByInput = viewInputs.length > 0;
  // Follow groups (a draw rule's wrappers, partedits.js): the same motion as
  // the group they stand in for, in every state and input.
  const followers = Object.entries(parts).filter(([, p]) => p.follows).map(([name, p]) => [name, p.follows]);
  for (const [f, leader] of followers) if (!parts[leader]) throw new Error(`${rig.name}: "${f}" follows "${leader}", which isn't a part`);
  const follow = (pose) => {
    if (!followers.length || !pose) return pose;
    const out = { ...pose };
    for (const [f, leader] of followers) if (pose[leader]) out[f] = { ...pose[leader] };
    return out;
  };
  // Inputs name the default views' parts: an extra front-like view's parts
  // (quarter_pupils) move with them, and a mirror of the side view
  // (sideFlip) mirrors every view that faces a way: profile, three-quarter
  // and diagonal, whatever they're called.
  const FACING = new Set(['side', 'quarter', 'downQuarter', 'upQuarter']);
  const flips = views.filter((v) => FACING.has(VK.kindOf(v, kinds)) && parts[`${v}Flip`]).map((v) => `${v}Flip`);
  const isSideFlip = (p) => { const m = /^(.+)Flip$/.exec(p); return !!m && (views.includes(m[1]) ? VK.kindOf(m[1], kinds) === 'side' : m[1] === 'side'); };
  const widen = (pose) => {
    if (!pose) return pose;
    const out = { ...pose };
    for (const [p, ch] of Object.entries(pose)) {
      if (isSideFlip(p)) { for (const f of flips) if (!out[f]) out[f] = { ...ch }; continue; }
      for (const v of views) {
        if (!naming[v] || naming[v].side || !naming[v].prefix) continue;
        const t = VK.translate(p, v, naming, parts);
        if (t && t !== p && parts[t] && !out[t]) out[t] = { ...ch };
      }
    }
    return follow(out);
  };
  const inputsOut = {};
  for (const [name, d] of Object.entries(inputs)) {
    if (d.views) { inputsOut[name] = d; continue; }
    const e = { ...d };
    if (d.toggle) e.toggle = { ...d.toggle, ...(d.toggle.on ? { on: widen(d.toggle.on) } : {}), ...(d.toggle.off ? { off: widen(d.toggle.off) } : {}) };
    if (d.blend) e.blend = { ...d.blend, poses: d.blend.poses.map(widen) };
    inputsOut[name] = e;
  }

  // A part's turn on the stage over a state (its own and its parents' rotations), for groups that turn with a limb.
  const above = {}, home = {};
  for (const v of views) { const w = (n, parent) => { if (n.kind !== 'part') return; above[n.name] = parent; home[n.name] = v; n.children.forEach((c) => w(c, n.name)); }; w(rig.views[v], null); }
  const PR = require('../../editor/props');
  const turnOf = (def, pose, view) => require('./hands').turnKeys(def.turn, {
    parts, inView: (p) => home[p] === view,
    world: (p, t) => { let a = 0; for (let q = p; q; q = above[q]) { const v = (pose[q] || {}).rot; if (v !== undefined) a += PR.valueAt(v, t, 'rot'); } return a; },
  });

  const states = [];
  const used = {}; // part -> Set(channels) keyed by any state
  for (const name of names) {
    const entry = table[name];
    if (!entry) throw new Error(`no pose for state "${name}"`);
    const st = setup.states[name] || {};
    let view = st.view || views[0];
    let moved = false; // played on a stand-in: every key follows into its parts
    if (!viewByInput && !views.includes(view)) {
      const alt = VK.pick(view, views, kinds);
      if (!alt) throw new Error(`state "${name}" uses view "${view}", which ${rig.name} doesn't have`);
      view = alt; moved = true;
    }
    // An extra front-like view (quarter_…) takes the front's keys too.
    const extra = !viewByInput && naming[view] && !naming[view].side && !!naming[view].prefix;
    const pose = {};
    const alias = {}; // a part of the played view -> the keyed part it takes its keys from
    for (const [part, ch] of Object.entries(entry.parts)) if (parts[part]) pose[part] = { ...ch };
    for (const [part, ch] of Object.entries(entry.parts)) {
      const t = moved || extra ? VK.translate(part, view, naming, parts) : parts[part] ? null : inView(part, view);
      if (t && t !== part && !pose[t]) { pose[t] = { ...ch }; alias[t] = part; }
    }
    if (!viewByInput) for (const v of views) pose[v] = { opacity: v === view ? 1 : 0 };
    const looks = {}; // each expression over the state, as keys
    for (const [sw, def] of Object.entries(switches)) {
      // A group that turns with a limb (hands.js) picks its own side, unless the state picks one.
      const turned = def.turn && st[sw] === undefined && !viewByInput ? turnOf(def, pose, view) : null;
      const keys = switchKeys(turned || st[sw], def.default);
      looks[sw] = keys.length === 1 ? keys[0].v : keys;
      for (const k of keys) if (!def.options[k.v]) throw new Error(`state "${name}": ${sw} has no option "${k.v}"`);
      const all = new Set(Object.values(def.options).flat());
      for (const p of all) {
        if (!parts[p]) continue;
        const on = (o) => (def.options[o].includes(p) ? 1 : 0);
        const v = keys.length === 1 ? on(keys[0].v) : keys.map((k) => ({ t: k.t, v: on(k.v), ease: 'hold' }));
        pose[p] = { ...(pose[p] || {}), opacity: v };
      }
    }
    for (const [f, leader] of followers) { if (pose[leader]) pose[f] = { ...pose[leader] }; else delete pose[f]; }
    // view: the view it plays on (null when an input picks views); asked: the one it names.
    states.push({ name, entry, pose, view: viewByInput ? null : view, asked: st.view || null, alias, looks });
    for (const [part, ch] of Object.entries(pose)) {
      used[part] = used[part] || new Set();
      for (const c of Object.keys(ch)) used[part].add(c);
    }
  }
  // Every animated property keyed in every state: a property a state doesn't
  // key would otherwise keep whatever the previous state left (Rive), or
  // jump (CSS).
  const rest = (part, ch) => (ch === 'opacity' ? parts[part].opacity : ch.startsWith('k:') ? 0 : REST[ch]);
  for (const s of states) {
    const full = {};
    for (const [part, chs] of Object.entries(used)) {
      full[part] = {};
      for (const ch of chs) full[part][ch] = s.pose[part] && s.pose[part][ch] != null ? s.pose[part][ch] : rest(part, ch);
    }
    s.full = full;
  }

  return { parts, names, states, inputs: inputsOut, rest, viewByInput };
}

// A state's pick of a switch group as keys: [{t, v: option}], sorted, from 0
// to 1 (one key when it holds one option).
function switchKeys(pick, dflt) {
  if (!Array.isArray(pick)) return [{ t: 0, v: pick || dflt }];
  const ks = pick.filter((k) => k && typeof k.v === 'string' && Number.isFinite(+k.t)).map((k) => ({ t: Math.max(0, Math.min(1, +k.t)), v: k.v })).sort((a, b) => a.t - b.t);
  if (!ks.length) return [{ t: 0, v: dflt }];
  if (ks.every((k) => k.v === ks[0].v)) return [{ t: 0, v: ks[0].v }];
  if (ks[0].t > 0) ks.unshift({ t: 0, v: ks[0].v });
  if (ks[ks.length - 1].t < 1) ks.push({ t: 1, v: ks[ks.length - 1].v });
  return ks;
}

module.exports = { resolve, partsOf, treeOf, REST, switchKeys };
