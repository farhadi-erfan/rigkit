// Draw rules (edits/parts.json "drawRules", like Rive's Draw Order rules): a
// part drawn above or below a part outside its own group, still moving with
// its group. `rigkit parts <char> order <part> --after|--before <p>` with <p>
// outside the group makes one; the build wraps the part in follow groups that
// play their group's motion, in the states, the inputs and both outputs.
// On a temporary copy of the repo (the example cat).
//   node test/draw-rules.test.js
'use strict';
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const ROOT = path.join(__dirname, '..');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'rigkit-rules-'));
fs.cpSync(ROOT, tmp, { recursive: true, filter: (f) => !/[/\\](\.git|node_modules|\.rigkit|rigkit-verify|rigkit-render)([/\\]|$)/.test(f) });
for (const d of fs.readdirSync(path.join(tmp, 'examples'))) fs.rmSync(path.join(tmp, 'examples', d, 'edits'), { recursive: true, force: true });
const rk = (...args) => {
  const r = spawnSync(process.execPath, [path.join(tmp, 'bin', 'rigkit.js'), ...args], { cwd: tmp, encoding: 'utf8' });
  return { ok: r.status === 0, out: (r.stdout || '') + (r.stderr || '') };
};
const C = require(path.join(tmp, 'js/lib/config'));
const { resolve } = require(path.join(tmp, 'js/lib/states'));
const SVG = require(path.join(tmp, 'js/lib/svg'));
const OPS = require(path.join(tmp, 'js/lib/ops'));
const PE = require(path.join(tmp, 'js/lib/partedits'));
const charDir = path.join(tmp, 'examples', 'cat');
const load = () => { const cfg = C.load(path.join(tmp, 'rigkit.config.js')); const ch = cfg.characters.find((c) => c.name === 'cat'); return { cfg, ch, rig: C.readRig(ch) }; };
const kids = (n) => n.children.filter((c) => c.kind === 'part').map((c) => c.name);

try {
  // The example's front view: tail, torso (arms inside), legL, legR.
  let { rig } = load();
  assert.deepStrictEqual(kids(rig.views.front), ['tail', 'torso', 'legL', 'legR']);

  // 1. A part outside the group: a draw rule, and it says so.
  let r = rk('parts', 'cat', 'order', 'armL', '--after', 'legR');
  assert.ok(r.ok, r.out);
  assert.ok(/draw rule: armL above legR .*still moves with torso/.test(r.out), r.out);
  r = rk('parts', 'cat', 'order', 'armR', '--after', 'legR');
  assert.ok(r.ok, r.out);
  assert.deepStrictEqual(PE.read(charDir).drawRules, { armL: { above: 'legR' }, armR: { above: 'legR' } });

  // 2. The tree: each arm in a follow group of the torso, above the legs, in the order made.
  ({ rig } = load());
  const front = rig.views.front;
  assert.deepStrictEqual(kids(front), ['tail', 'torso', 'legL', 'legR', 'torso-for-armL', 'torso-for-armR']);
  const torso = front.children.find((c) => c.name === 'torso');
  const f = front.children.find((c) => c.name === 'torso-for-armL');
  assert.strictEqual(f.follows, 'torso');
  assert.deepStrictEqual(f.pivot, torso.pivot);
  assert.deepStrictEqual(kids(f), ['armL']);
  assert.ok(!kids(torso).includes('armL'), 'out of the torso');

  // 3. Motion: the follow group plays the torso's channels in every state.
  const { cfg, ch } = load();
  const setup = C.setupFor(cfg, ch);
  const R = resolve(rig, setup, ch.options);
  assert.strictEqual(R.parts['torso-for-armL'].follows, 'torso');
  let moved = 0;
  for (const s of R.states) {
    assert.deepStrictEqual(s.full['torso-for-armL'], s.full.torso, `state ${s.name}`);
    if (s.full.torso && Object.keys(s.full.torso).length) moved++;
  }
  assert.ok(moved > 0, 'the torso moves in some states (else this proves nothing)');
  // A still frame (no CSS): where the torso moves, its follow groups carry the
  // very same transform, so the arms are where they were inside the torso.
  const torsoTransform = (st, fr) => {
    const v = SVG.poseFrame(rig, setup, ch, st, fr);
    const counts = {};
    for (const m of v.matchAll(/<g transform="([^"]+)"/g)) counts[m[1]] = (counts[m[1]] || 0) + 1;
    return Math.max(0, ...Object.values(counts));
  };
  const busy = R.states.find((s) => s.full.torso && Object.values(s.full.torso).some((v) => typeof v !== 'number'));
  assert.ok(busy, 'a state where the torso is animated');
  assert.ok(torsoTransform(busy.name, Math.floor(busy.entry.frames / 3)) >= 3, `${busy.name}: the torso's transform on the torso and both follow groups`);
  // The animated SVG: the arm's group comes after the legs, and gets the torso's keyframes.
  const art = SVG.build(rig, setup, ch, null);
  const text = typeof art === 'string' ? art : JSON.stringify(art);
  assert.ok(text.indexOf('p-legR') < text.indexOf('p-torso-for-armL'), 'drawn above the legs');
  assert.ok(/rk-cat-wave-torso-for-armL/.test(text) === /rk-cat-wave-torso\b/.test(text), 'animated where the torso is');

  // 4. The studio's own layout saves keep the rules.
  const { layout } = OPS.layoutOf(charDir);
  OPS.saveLayout(charDir, layout);
  assert.deepStrictEqual(PE.read(charDir).drawRules, { armL: { above: 'legR' }, armR: { above: 'legR' } });

  // 5. The build and the layers list take it.
  r = rk('build', 'cat');
  assert.ok(r.ok, r.out);
  r = rk('parts', 'cat', 'list', '--view', 'front');
  assert.ok(/torso-for-armL\n\s+armL/.test(r.out), r.out);

  // 6. Nonsense is refused; a part in its own subtree, or another view.
  r = rk('parts', 'cat', 'order', 'armL', '--after', 'foreL');
  assert.ok(!r.ok && /holds the other/.test(r.out), r.out);
  r = rk('parts', 'cat', 'order', 'armL', '--after', 'sLegN');
  assert.ok(!r.ok && /view/.test(r.out), r.out);

  // 7. A plain restack drops the rule: the arm goes back into the torso.
  r = rk('parts', 'cat', 'order', 'armL', '--front');
  assert.ok(r.ok, r.out);
  assert.deepStrictEqual(PE.read(charDir).drawRules, { armR: { above: 'legR' } });
  ({ rig } = load());
  assert.ok(kids(rig.views.front.children.find((c) => c.name === 'torso')).includes('armL'));

  console.log('draw rules: ok');
} finally {
  fs.rmSync(tmp, { recursive: true, force: true });
}
