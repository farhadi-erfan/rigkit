// The Animate tab's Properties (After Effects' Transform model): the rules in
// editor/props.js (stopwatch, auto-key, keys at the playhead, linked scale),
// the CLI that edits the same way (rigkit anim <char> set | stopwatch | reset),
// layer labels (js/lib/labels.js, rigkit parts <char> label | labels), and the
// studio's data and page. On a temporary copy of the repo (the example cat).
//   node test/props.test.js
'use strict';
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const ROOT = path.join(__dirname, '..');
const PR = require('../editor/props');
const L = require('../js/lib/labels');

// ---- 1. the rules ----------------------------------------------------------------
const F = 60;
// Stopwatch off: a change holds; with auto-key it keys (one key, at the playhead).
assert.strictEqual(PR.setValue(undefined, { t: 0.5, v: 12, frames: F }), 12);
assert.strictEqual(PR.setValue(3, { t: 0.5, v: 12, frames: F }), 12);
assert.deepStrictEqual(PR.setValue(3, { t: 0.5, v: 12, frames: F, autokey: true }), [{ t: 0.5, v: 12 }]);
// Stopwatch on: a key at the playhead (snapped to a frame), or the one there changed.
const ks = [{ t: 0, v: 0 }, { t: 1, v: 10, ease: 'out' }];
assert.deepStrictEqual(PR.setValue(ks, { t: 0.5004, v: 5, frames: F }), [{ t: 0, v: 0 }, { t: 0.5, v: 5 }, { t: 1, v: 10, ease: 'out' }]);
assert.deepStrictEqual(PR.setValue(ks, { t: 1, v: 20, frames: F }), [{ t: 0, v: 0 }, { t: 1, v: 20, ease: 'out' }], 'the key there keeps its easing');
assert.deepStrictEqual(ks, [{ t: 0, v: 0 }, { t: 1, v: 10, ease: 'out' }], 'not changed in place');
assert.throws(() => PR.setValue(1, { v: 'x' }), /number/);
// After Effects' keyframe assistants on per-segment easing (a key's ease is the
// segment leaving it: in = slow leaving, out = slow arriving).
{
  const ks3 = [{ t: 0, v: 0, ease: 'linear' }, { t: 0.5, v: 10, ease: 'linear' }, { t: 1, v: 0 }];
  const eases = (m, idx) => PR.easeKeys(ks3, idx, m).map((k) => k.ease || 'inout');
  assert.deepStrictEqual(eases('easy', [1]), ['out', 'in', 'inout'], 'F9: slow into the key and out of it');
  assert.deepStrictEqual(eases('easeIn', [1]), ['out', 'linear', 'inout'], 'Shift+F9: the segment before only');
  assert.deepStrictEqual(eases('easeOut', [1]), ['linear', 'in', 'inout'], 'Ctrl+Shift+F9: the segment after only');
  assert.deepStrictEqual(eases('easy', [0, 1, 2]), ['inout', 'inout', 'inout']);
  assert.deepStrictEqual(PR.easeKeys([{ t: 0, v: 0 }, { t: 1, v: 1 }], [0, 1], 'linear').map((k) => k.ease), ['linear', undefined], 'the last key is left alone');
  assert.deepStrictEqual(eases('hold', [1]), ['linear', 'hold', 'inout']);
  assert.deepStrictEqual(PR.easeKeys(PR.easeKeys(ks3, [1], 'hold'), [1], 'hold')[1].ease, 'linear', 'hold again: back to linear');
  assert.strictEqual(ks3[1].ease, 'linear', 'the keys passed in stay as they were');
  assert.throws(() => PR.easeKeys(ks3, [1], 'bounce'), /easy, easeIn/);
}
// The stopwatch: on keys the value at the playhead; off holds it and drops the keys.
assert.deepStrictEqual(PR.stopwatch(7, true, { t: 0.25, frames: F, chan: 'rot' }), { value: [{ t: 0.25, v: 7 }], removed: 0 });
assert.deepStrictEqual(PR.stopwatch(undefined, true, { t: 0, frames: F, chan: 'sx' }), { value: [{ t: 0, v: 1 }], removed: 0 }, 'at rest: scale 1');
assert.deepStrictEqual(PR.stopwatch(ks, false, { t: 0.5, frames: F, chan: 'rot' }), { value: 5, removed: 2 });
assert.strictEqual(PR.valueAt(undefined, 0.3, 'opacity'), 1);
assert.strictEqual(PR.valueAt([{ t: 0.3, v: 4 }], 0.9, 'x'), 4, 'one key: that value throughout');
// Linked scale keeps the ratio.
assert.strictEqual(PR.linkedScale(1, 0.5, 2), 1);
assert.strictEqual(PR.linkedScale(0, 0.5, 2), 2);
// The diamond between the key arrows: a key at the playhead in every channel, or none.
const pos = { x: [{ t: 0, v: 0 }, { t: 1, v: 10 }], y: 4 };
const added = PR.toggleKey(pos, 0.5, F);
assert.deepStrictEqual(added, { x: [{ t: 0, v: 0 }, { t: 0.5, v: 5 }, { t: 1, v: 10 }], y: [{ t: 0.5, v: 4 }] });
assert.deepStrictEqual(PR.toggleKey(added, 0.5, F), { x: [{ t: 0, v: 0 }, { t: 1, v: 10 }], y: 4 }, 'the last key gone: held');
assert.deepStrictEqual(PR.keyTimes(added, F), [0, 0.5, 1], 'merged per frame');
assert.strictEqual(PR.prevKey([0, 0.5, 1], 0.5, F), 0); assert.strictEqual(PR.nextKey([0, 0.5, 1], 0.5, F), 1); assert.strictEqual(PR.nextKey([0, 0.5, 1], 1, F), undefined);
// Shown as people read them: scale and opacity in %.
assert.strictEqual(PR.show(PR.propOf('sx'), 1.1), 110); assert.strictEqual(PR.unshow(PR.propOf('opacity'), 50), 0.5);
assert.deepStrictEqual(PR.PROPS.map((p) => p.chans).flat().sort(), [...PR.CHANNELS].sort(), 'every channel is in one property');

// ---- 2. labels -------------------------------------------------------------------
const views = ['front', 'side'];
const cases = { rig: 'Whole body', tail: 'Tail', armL: 'Left arm', foreR: 'Right forearm', mSmile: 'Mouth: smile', sArmN: 'Near arm', sShinF: 'Far shin', smOpen: 'Mouth: open', sRig: 'Whole body', sTorso: 'Torso' };
for (const [id, want] of Object.entries(cases)) assert.strictEqual(L.auto(id, id.startsWith('s') && id !== 'sweat' ? 'side' : 'front', views), want, id);
assert.strictEqual(L.auto('uHandL', 'up', ['down', 'up', 'side']), 'Left hand');
assert.strictEqual(L.auto('sweat', 'front', views), 'Sweat', 'no prefix stripped in the first view');
// A view named in the part (quarter_armL), and a copied view's parts (downRight_sArmN).
assert.strictEqual(L.auto('quarter_armL', 'quarter', ['front', 'quarter', 'side']), 'Left arm');
assert.strictEqual(L.auto('quarter_mPant', 'quarter', ['front', 'quarter', 'side']), 'Mouth: pant');
assert.strictEqual(L.auto('downRight_sArmN', 'downRight', ['down', 'up', 'side', 'downRight']), 'Near arm');
assert.throws(() => L.validate({ a: '' }), /1 to 40/);

// ---- 3. the CLI, on a copy --------------------------------------------------------
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'rigkit-props-'));
fs.cpSync(ROOT, tmp, { recursive: true, filter: (f) => !/[/\\](\.git|node_modules|\.rigkit|rigkit-verify|rigkit-render)([/\\]|$)/.test(f) });
for (const d of fs.readdirSync(path.join(tmp, 'examples'))) fs.rmSync(path.join(tmp, 'examples', d, 'edits'), { recursive: true, force: true });
const rk = (...args) => { const r = spawnSync(process.execPath, [path.join(tmp, 'bin', 'rigkit.js'), ...args], { cwd: tmp, encoding: 'utf8' }); return { ok: r.status === 0, out: (r.stdout || '') + (r.stderr || '') }; };
const editsDir = path.join(tmp, 'examples', 'cat', 'edits');
const poses = () => JSON.parse(fs.readFileSync(path.join(editsDir, 'poses.json'), 'utf8'));
try {
  // set: held where the stopwatch is off; a key at --at where it's on.
  let r = rk('anim', 'cat', 'set', 'wave', 'armL', '--rot', '12');
  assert.ok(r.ok && /rot 12 \(held\)/.test(r.out), r.out);
  assert.strictEqual(poses().wave.parts.armL.rot, 12);
  r = rk('anim', 'cat', 'set', 'wave', 'tail', '--rot', '30', '--at', '60');
  assert.ok(r.ok && /keyed at 60f/.test(r.out), r.out);
  assert.ok(poses().wave.parts.tail.rot.some((k) => k.t === 0.25 && k.v === 30));
  // --autokey keys a held channel at --at.
  r = rk('anim', 'cat', 'set', 'wave', 'armL', '--x', '3', '--at', '30', '--autokey');
  assert.ok(r.ok, r.out);
  assert.deepStrictEqual(poses().wave.parts.armL.x, [{ t: 0.125, v: 3 }]);
  // stopwatch: off asks first (--yes) when it drops keys; on keys at --at.
  r = rk('anim', 'cat', 'stopwatch', 'wave', 'tail', 'rotation', 'off', '--at', '60');
  assert.ok(!r.ok && /add --yes/.test(r.out), r.out);
  r = rk('anim', 'cat', 'stopwatch', 'wave', 'tail', 'rotation', 'off', '--at', '60', '--yes');
  assert.ok(r.ok && /held at 30/.test(r.out), r.out);
  assert.strictEqual(poses().wave.parts.tail.rot, 30);
  r = rk('anim', 'cat', 'stopwatch', 'wave', 'armL', 'scale', 'on', '--at', '120');
  assert.ok(r.ok, r.out);
  assert.deepStrictEqual([poses().wave.parts.armL.sx, poses().wave.parts.armL.sy], [[{ t: 0.5, v: 1 }], [{ t: 0.5, v: 1 }]]);
  // reset: back to the project's pose.
  r = rk('anim', 'cat', 'reset', 'wave', 'armL', 'scale');
  assert.ok(r.ok && /sx, sy back/.test(r.out), r.out);
  assert.ok(!('sx' in poses().wave.parts.armL));
  r = rk('anim', 'cat', 'reset', 'wave', 'tail');
  assert.ok(r.ok, r.out);
  assert.ok(!poses().wave.parts.tail);
  // set with no --at on an animated channel: one held value in place of the
  // track (the removed keys are listed).
  r = rk('anim', 'cat', 'set', 'wave', 'tail', '--rot', '5');
  assert.ok(r.ok && /rot 5 \(held; replaced \d+ keys?: 0f /.test(r.out), r.out);
  assert.strictEqual(poses().wave.parts.tail.rot, 5);
  r = rk('anim', 'cat', 'reset', 'wave', 'tail');
  assert.ok(r.ok, r.out);
  // The build takes one-key channels (a stopwatch just turned on): SVG and Rive scene.
  // ease: the keyframe assistants on the keys at --at, or --all.
  r = rk('anim', 'cat', 'ease', 'wave', 'tail', 'rotation', 'easy');
  assert.ok(!r.ok && /--at <frame>.*--all/.test(r.out), r.out);
  r = rk('anim', 'cat', 'ease', 'wave', 'tail', 'rotation', 'hold', '--all');
  assert.ok(r.ok && /hold/.test(r.out), r.out);
  const held = poses().wave.parts.tail.rot;
  assert.ok(held.slice(0, -1).every((k) => k.ease === 'hold'), JSON.stringify(held));
  const f1 = Math.round(held[1].t * 240);
  r = rk('anim', 'cat', 'ease', 'wave', 'tail', 'rotation', 'ease-in', '--at', String(f1));
  assert.ok(r.ok, r.out);
  assert.deepStrictEqual(poses().wave.parts.tail.rot.slice(0, 2).map((k) => k.ease), ['out', 'hold'], 'Easy Ease In: the segment arriving at the key');
  r = rk('anim', 'cat', 'ease', 'wave', 'armL', 'rotation', 'easy', '--all');
  assert.ok(!r.ok && /isn't animated/.test(r.out), r.out);
  r = rk('anim', 'cat', 'reset', 'wave', 'tail');
  assert.ok(r.ok, r.out);
  r = rk('build', 'cat');
  assert.ok(r.ok, r.out);
  const C = require(path.join(tmp, 'js/lib/config'));
  const cfg = C.load(path.join(tmp, 'rigkit.config.js'));
  const ch = cfg.characters.find((c) => c.name === 'cat');
  const scene = require(path.join(tmp, 'js/lib/rive')).scene(C.readRig(ch), C.setupFor(cfg, ch), ch);
  assert.ok(scene.rml.length > 1000, 'the Rive scene builds');

  // Labels: set, listed, kept by a rename, back to their own.
  r = rk('parts', 'cat', 'label', 'sArmN', 'Back', 'arm');
  assert.ok(r.ok && /"Back arm"/.test(r.out), r.out);
  r = rk('parts', 'cat', 'labels', '--json');
  const labels = JSON.parse(r.out);
  assert.deepStrictEqual(labels.sArmN, { label: 'Back arm', auto: false, view: 'side', made: 'Near arm' });
  assert.deepStrictEqual(labels.sShinF, { label: 'Far shin', auto: true, view: 'side' });
  r = rk('parts', 'cat', 'rename', 'sArmN', 'sArmBack');
  assert.ok(r.ok && /labels/.test(r.out), r.out);
  assert.deepStrictEqual(JSON.parse(fs.readFileSync(path.join(editsDir, 'parts.json'), 'utf8')).labels, { sArmBack: 'Back arm' });
  r = rk('parts', 'cat', 'label', 'sArmBack', '--clear');
  assert.ok(r.ok && /its own label/.test(r.out), r.out);
  assert.ok(!fs.existsSync(path.join(editsDir, 'parts.json')) || !JSON.parse(fs.readFileSync(path.join(editsDir, 'parts.json'), 'utf8')).labels, 'no labels left: the section goes');
  r = rk('parts', 'cat', 'label', 'nope', 'x');
  assert.ok(!r.ok && /no part "nope"/.test(r.out), r.out);
} finally {
  fs.rmSync(tmp, { recursive: true, force: true });
}

// ---- 4. the studio: its data and its page ----------------------------------------
(async () => {
  const { serve } = require('../js/lib/serve');
  const log = console.log; console.log = () => {};
  const s = await new Promise((ok) => { const x = serve({ root: ROOT, out: '', port: 0, page: 'editor/studio.html', config: path.join(ROOT, 'rigkit.config.js') }); x.on('listening', () => ok(x)); });
  try {
    const base = `http://127.0.0.1:${s.address().port}`;
    const d = await (await fetch(`${base}/studio/cat`)).json();
    assert.strictEqual(d.labels.sArmN.label, 'Near arm');
    assert.strictEqual(d.labels.sArmN.view, 'side');
    assert.ok('labels' in d.edits, 'labels are an edit kind the page saves');
    const page = await (await fetch(`${base}/`)).text();
    assert.ok(page.includes('<script src="/rigkit/editor/props.js">'), 'the page loads the shared rules');
    assert.strictEqual((await fetch(`${base}/rigkit/editor/props.js`)).status, 200);
    for (const id of ['aStates', 'aProps', 'aAutokey', 'toasts', 'hStatus']) assert.ok(page.includes(`id="${id}"`), id);
    // Phase 2: stage handles, After Effects' shortcuts and keyframe assistants.
    for (const f of ['function drawStage', 'function setChans', 'function reveal(', 'function assist(', "KeyU: 'keyed'", "'Easy Ease In'"]) assert.ok(page.includes(f), f);
    assert.ok(!/\+ channel|Click a ◆ on the timeline|Edits save to <code>/.test(page), 'the old channel button and standing instructions are gone');
    // Every edit the panel makes has a command (the UI and the CLI stay level).
    const help = spawnSync(process.execPath, [path.join(ROOT, 'bin', 'rigkit.js'), 'help'], { encoding: 'utf8' }).stdout;
    for (const cmd of ['set <state> <part>', 'stopwatch <state> <part>', 'reset <state> <part>', 'label <part>', 'pivot <part>']) assert.ok(help.includes(cmd), `rigkit help names ${cmd}`);
  } finally { s.close(); console.log = log; }
  console.log('properties: ok');
})().catch((e) => { console.error(e); process.exit(1); });
