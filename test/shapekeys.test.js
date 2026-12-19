// Dynamic layers: a part's key shapes (edits/parts/<file>__<key>.svg, copies of
// its art with the points moved), blended by amounts the states key (k:<key>,
// 0..1). The CLI (parts key/keys, path --key, anim key --shape), the build
// (meta.dynamic, the CSS custom property, still frames blended), a key shape
// that can't blend, the Rive export leaving them out, and a captured face
// driving them (lip sync). On a temporary copy of the repo (the example cat).
//   node test/shapekeys.test.js
'use strict';
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const ROOT = path.join(__dirname, '..');
const SK = require('../js/lib/shapekeys');
const T = require('../js/lib/posetake');

// ---- the pieces --------------------------------------------------------------
{
  const a = SK.geometry('<path d="M0 0 L10 0 L10 10Z" fill="#000"/>');
  const b = SK.geometry('<path d="M0 0 L20 0 L20 10Z" fill="#000"/>');
  assert.strictEqual(SK.mismatch(a, b), null);
  assert.deepStrictEqual(SK.blend(a, { wide: b }, { wide: 0.5 }), { d: 'M0 0 L15 0 L15 10Z' });
  assert.ok(SK.mismatch(a, SK.geometry('<path d="M0 0 L10 0 L10 10 L0 10Z"/>')), 'a point added: no blend');
  assert.ok(SK.isKeyChannel('k:open') && !SK.isKeyChannel('rot'));
}

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'rigkit-shapekeys-'));
fs.cpSync(ROOT, tmp, { recursive: true, filter: (f) => !/[/\\](\.git|node_modules|\.rigkit|rigkit-verify|rigkit-render)([/\\]|$)/.test(f) });
for (const d of fs.readdirSync(path.join(tmp, 'examples'))) fs.rmSync(path.join(tmp, 'examples', d, 'edits'), { recursive: true, force: true });
const rk = (...args) => { const r = spawnSync(process.execPath, [path.join(tmp, 'bin', 'rigkit.js'), ...args], { cwd: tmp, encoding: 'utf8' }); return { ok: r.status === 0, out: (r.stdout || '') + (r.stderr || ''), stdout: r.stdout || '' }; };
const json = (...args) => { const r = rk(...args, '--json'); assert.ok(r.ok, `rigkit ${args.join(' ')}: ${r.out}`); return JSON.parse(r.stdout); };
const must = (...args) => { const r = rk(...args); assert.ok(r.ok, `rigkit ${args.join(' ')}: ${r.out}`); return r.out; };
const cat = path.join(tmp, 'examples', 'cat');

try {
  // A key shape: wider and flatter than the drawing, the same two arcs.
  must('parts', 'cat', 'path', 'mOpen', '0', '--d', 'M344 332 A28 10 0 1 0 400 332 A28 10 0 1 0 344 332 Z', '--key', 'ah');
  assert.ok(fs.existsSync(path.join(cat, 'edits', 'parts', 'mOpen__ah.svg')));
  const keys = json('parts', 'cat', 'keys');
  assert.deepStrictEqual(keys.map((k) => [k.key, k.part, k.works]), [['ah', 'mOpen', true]]);

  // Keyed in idle (whose mouth is open): 0 -> 1 -> 0.
  for (const [at, v] of [['0', 0], ['0.5t', 1], ['1t', 0]]) must('anim', 'cat', 'key', 'idle', 'mOpen', '--at', at, '--shape', `ah:${v}`);
  assert.ok(!rk('anim', 'cat', 'key', 'idle', 'mOpen', '--at', '0', '--shape', 'ah:2').ok, 'past 1: refused');
  const poses = JSON.parse(fs.readFileSync(path.join(cat, 'edits', 'poses.json'), 'utf8'));
  assert.deepStrictEqual(poses.idle.parts.mOpen['k:ah'].map((k) => k.v), [0, 1, 0]);
  poses.idle.switches = { ...(poses.idle.switches || {}), mouth: 'open' };
  fs.writeFileSync(path.join(cat, 'edits', 'poses.json'), JSON.stringify(poses));

  // The build: the shape tagged, its numbers in meta.dynamic, the amount animated.
  must('build', 'cat');
  const A = require(path.join(tmp, 'examples', 'build', 'cat.rigkit.js'));
  const dyn = A.meta.dynamic && A.meta.dynamic.mOpen;
  assert.ok(dyn && dyn.keys.includes('ah'), JSON.stringify(A.meta.dynamic));
  const g = Object.values(dyn.shapes)[0].d;
  assert.strictEqual(g.base.length, g.keys.ah.length);
  assert.ok(/data-rk-s="mOpen:\d+"/.test(A.svg));
  assert.ok(/@property --rk-k-ah/.test(A.css) && /--rk-k-ah:1;/.test(A.css), 'the amount is animated');

  // Still frames blend in Node: frame 126 (all of it) differs from frame 0.
  const S = require(path.join(tmp, 'js/lib/svg'));
  const C = require(path.join(tmp, 'js/lib/config'));
  const cfg = C.load(path.join(tmp, 'rigkit.config.js'));
  const ch = cfg.characters.find((c) => c.name === 'cat');
  const rig = C.readRig(ch), setup = C.setupFor(cfg, ch);
  const f0 = S.poseFrame(rig, setup, ch, 'idle', 0), f1 = S.poseFrame(rig, setup, ch, 'idle', 126), f2 = S.poseFrame(rig, setup, ch, 'idle', 252);
  assert.notStrictEqual(f0, f1, 'the still frame shows the blend');
  assert.strictEqual(f0, f2, 'and goes back');

  // The Rive export keeps the drawing: no k: channel in it.
  const R = require(path.join(tmp, 'js/lib/rml'));
  const fake = { parts: { mOpen: { id: 7, rest: { x: 0, y: 0 } } } };
  const xml = R.animationRml(fake, 'idle', 1, 60, true, { mOpen: { 'k:ah': [{ t: 0, v: 0 }, { t: 1, v: 1 }], rot: 5 } }, '');
  assert.ok(/rotation/.test(xml) && !/k:ah|undefined/.test(xml), xml);

  // A key shape with a point added doesn't blend: said, and left out.
  must('parts', 'cat', 'path', 'mOpen', '0', '--d', 'M344 332 L360 340 A28 10 0 1 0 400 332 A28 10 0 1 0 344 332 Z', '--key', 'oo');
  const bad = json('parts', 'cat', 'keys').find((k) => k.key === 'oo');
  assert.strictEqual(bad.works, false);
  assert.ok(/NOT USED/.test(must('parts', 'cat', 'keys')));
  must('parts', 'cat', 'key', 'mOpen', 'oo', '--drop');
  assert.ok(!fs.existsSync(path.join(cat, 'edits', 'parts', 'mOpen__oo.svg')));

  // Lip sync: a talking take moves the mouth's "ah" with the jaw, every frame.
  const fr = [];
  for (let i = 0; i < 60; i++) { const t = i / 30; fr.push({ t, f: { jawOpen: Math.max(0, Math.sin(t * 6)) * 0.7 } }); }
  const take = path.join(tmp, 'talk.pose.json');
  fs.writeFileSync(take, JSON.stringify({ 'rigkit-pose': 1, fps: 30, width: 640, height: 480, frames: fr }));
  const res = json('anim', 'cat', 'from-mocap', take, '--state', 'idle', '--keys');
  assert.deepStrictEqual(res.shapes, { mOpen: { ah: 'jaw open' } });
  assert.strictEqual(res.loop, false, 'a captured take plays once');
  assert.deepStrictEqual(res.switches.mouth, [{ t: 0, v: 'open' }], 'the lip-syncing mouth is the one shown');
  const ks = res.keys.mOpen['k:ah'];
  assert.ok(ks.length > 4 && Math.max(...ks.map((k) => k.v)) > 0.9 && Math.min(...ks.map((k) => k.v)) < 0.05, JSON.stringify(ks));
  // By name: a mouth's visemes; elsewhere expressions; unknown names left alone.
  const info = { fps: 30, faces: 1, frames: fr };
  const sk = T.shapeKeys(info, [{ part: 'mOpen', key: 'oo' }, { part: 'mOpen', key: 'zork' }, { part: 'browL', key: 'angry' }], [0, 1.9]);
  assert.deepStrictEqual(Object.keys(sk.keys), [], 'nothing moved but the jaw');
  assert.ok(sk.notes.some((n) => /zork/.test(n)));
  // --no-body: only the face (lip sync); a take with a body keys no body part.
  const withBody = JSON.parse(fs.readFileSync(take, 'utf8'));
  const nb = json('anim', 'cat', 'from-mocap', take, '--state', 'idle', '--keys', '--no-body');
  assert.deepStrictEqual(Object.keys(nb.keys), ['mOpen']);
  assert.deepStrictEqual(Object.keys(nb.keys.mOpen), ['k:ah']);
  assert.ok(withBody.frames.length);

  // The Animate assistant: a part's own key shapes are channels, 0..1.
  const AS = require(path.join(tmp, 'js/lib/assistant'));
  const actx = { name: 'cat', box: [100, 100], anchor: 'feet', tree: { front: [{ name: 'mOpen', depth: 1, pivot: [0, 0] }] }, states: [{ name: 'idle', frames: 60, loop: true }], state: { name: 'idle', frames: 60, loop: true, parts: {} }, switches: [], inputs: [], views: ['front'], shapeKeys: { mOpen: ['ah'] } };
  assert.ok(AS.animSchema(actx).properties.states.items.properties.channels.items.properties.channel.enum.includes('k:ah'));
  assert.ok(/lip|sounds/.test(AS.animPrompt(actx, 'make it talk', [])));
  const an = AS.animNormalize({ reply: '', changed: [], inputs: [], states: [{ name: 'idle', existing: true, view: '', expressions: [], frames: 0, loop: true, channels: [{ part: 'mOpen', channel: 'k:ah', keys: [{ t: 0, v: 0, ease: 'linear' }, { t: 0.5, v: 7, ease: 'linear' }, { t: 1, v: 0, ease: 'linear' }] }, { part: 'mOpen', channel: 'k:nope', keys: [{ t: 0, v: 1, ease: 'linear' }] }] }] }, actx);
  assert.deepStrictEqual(an.poses.idle.parts.mOpen['k:ah'].map((k) => k.v), [0, 1, 0]);
  assert.ok(an.notes.some((n) => /nope/.test(n)));

  // The Parts assistant: key shapes drawn with the part (a redraw in cubics),
  // kept when they match it, skipped with the reason when not.
  const PA = require(path.join(tmp, 'js/lib/partassist'));
  const cfg2 = C.load(path.join(tmp, 'rigkit.config.js')), ch2 = cfg2.characters.find((c) => c.name === 'cat');
  const { ctx: pctx, state: pst } = PA.context(cat, ch2, C.readRig(ch2), 'front', C.setupFor(cfg2, ch2));
  assert.deepStrictEqual(pctx.keys, { mOpen: ['ah'] });
  assert.ok(/Dynamic layers/.test(AS.partsPrompt(pctx, 'a mouth that can lip sync', [])));
  const ell = (cx, cy, rx, ry) => { const k = 0.5523; return `M${cx - rx} ${cy} C${cx - rx} ${cy - ry * k} ${cx - rx * k} ${cy - ry} ${cx} ${cy - ry} C${cx + rx * k} ${cy - ry} ${cx + rx} ${cy - ry * k} ${cx + rx} ${cy} C${cx + rx} ${cy + ry * k} ${cx + rx * k} ${cy + ry} ${cx} ${cy + ry} C${cx - rx * k} ${cy + ry} ${cx - rx} ${cy + ry * k} ${cx - rx} ${cy} Z`; };
  const P = (d) => ({ d, fill: '#5A2430', stroke: '#3B2A20', stroke_width: 4 });
  const raw = { reply: '', changed: [], transforms: [], restyles: [], splits: [], shapes: [{ part: 'mWavy', new: false, parent: '', group: '', option: '', base_part: '', base_option: '', paths: [P(ell(372, 332, 16, 6))] }], key_shapes: [{ part: 'mWavy', key: 'ee', paths: [P(ell(372, 332, 26, 5))] }, { part: 'mWavy', key: 'oo', paths: [P('M360 330 L380 330 L370 340 Z')] }] };
  const norm = AS.partsNormalize(raw, pctx);
  const prop = PA.propose(norm, cat, pst, C.setupFor(cfg2, ch2));
  assert.ok(prop.summary.includes('key shape ee for mWavy'), prop.summary.join('; '));
  assert.ok(norm.notes.some((n) => /oo doesn't match/.test(n)), norm.notes.join('; '));
  PA.writeSet(cat, prop.set);
  assert.ok(json('parts', 'cat', 'keys').some((k) => k.key === 'ee' && k.part === 'mWavy' && k.works));

  console.log('shapekeys ok');
} finally {
  fs.rmSync(tmp, { recursive: true, force: true });
}
