// Shape variants: a part's look for some states only ("This animation only" in
// the studio). The variant is a copy of the part's art (edits/parts/<file>_<name>.svg);
// the build wraps the part's own art as <file>_drawn and puts the variant
// beside it inside the same part (its children and motion untouched), and the
// expression group <file> picks one per state. The CLI (path --expression,
// variant, variants), the build and the resolved states. On a temporary copy
// of the repo (the example cat).
//   node test/variants.test.js
'use strict';
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const ROOT = path.join(__dirname, '..');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'rigkit-variants-'));
fs.cpSync(ROOT, tmp, { recursive: true, filter: (f) => !/[/\\](\.git|node_modules|\.rigkit|rigkit-verify|rigkit-render)([/\\]|$)/.test(f) });
for (const d of fs.readdirSync(path.join(tmp, 'examples'))) fs.rmSync(path.join(tmp, 'examples', d, 'edits'), { recursive: true, force: true });
const rk = (...args) => { const r = spawnSync(process.execPath, [path.join(tmp, 'bin', 'rigkit.js'), ...args], { cwd: tmp, encoding: 'utf8' }); return { ok: r.status === 0, out: (r.stdout || '') + (r.stderr || '') }; };
const cat = path.join(tmp, 'examples', 'cat');
const C = require(path.join(tmp, 'js/lib/config'));
const PE = require(path.join(tmp, 'js/lib/partedits'));
const { resolve, partsOf } = require(path.join(tmp, 'js/lib/states'));
const cfgOf = () => C.load(path.join(tmp, 'rigkit.config.js'));
const chOf = () => cfgOf().characters.find((c) => c.name === 'cat');

try {
  const states = Object.keys(C.setupFor(cfgOf(), chOf()).states);
  assert.ok(states.length >= 2, states.join(','));
  const [A, B] = states;
  const torsoKids = (rig) => { let t = null; const w = (n) => { if (n.kind !== 'part') return; if (n.name === 'torso') t = n; n.children.forEach(w); }; Object.values(rig.views).forEach(w); return t; };
  const before = torsoKids(C.readRig(chOf()));
  const childParts = before.children.filter((c) => c.kind === 'part').map((c) => c.name);

  // ---- the CLI: an outline in one look only ----------------------------------------
  let r = rk('parts', 'cat', 'path', 'torso', '0', '--d', 'M300 300L340 300L340 340Z', '--expression', 'puffed', '--state', A);
  assert.ok(r.ok && /in the "puffed" look only/.test(r.out) && r.out.includes(`${A} shows it`), r.out);
  const pe = PE.read(cat);
  assert.deepStrictEqual(pe.parts.torso_puffed, { variant: 'torso', option: 'puffed', shapes: true });
  assert.ok(!pe.parts.torso, 'the part as drawn is untouched');
  assert.ok(fs.readFileSync(PE.svgOf(cat, 'torso_puffed'), 'utf8').includes('d="M300 300L340 300L340 340Z"'));
  assert.deepStrictEqual(JSON.parse(fs.readFileSync(path.join(cat, 'edits', 'poses.json'), 'utf8'))[A].switches, { torso: 'puffed' });
  r = rk('parts', 'cat', 'variants', '--json');
  assert.deepStrictEqual(JSON.parse(r.out), [{ name: 'torso_puffed', group: 'torso', option: 'puffed', states: [A] }]);
  r = rk('parts', 'cat', 'path', 'torso', '0', '--d', 'M0 0L1 1Z', '--state', A);
  assert.ok(!r.ok && /--state goes with --expression/.test(r.out), r.out);
  r = rk('parts', 'cat', 'variant', 'torso', 'drawn');
  assert.ok(!r.ok, 'drawn is the part as drawn: it needs a state');
  r = rk('parts', 'cat', 'variant', 'torso', 'bad name');
  assert.ok(!r.ok && /expression name/.test(r.out), r.out);

  // ---- the build: the part's own art wrapped, the variant beside it ---------------
  const rig = C.readRig(chOf());
  const torso = torsoKids(rig);
  const kids = torso.children.filter((c) => c.kind === 'part').map((c) => c.name);
  assert.deepStrictEqual(kids.filter((k) => k.startsWith('torso_')), ['torso_drawn', 'torso_puffed'], kids.join(','));
  assert.deepStrictEqual(kids.filter((k) => !k.startsWith('torso_')), childParts, 'its children stay its children');
  const drawn = torso.children.find((c) => c.name === 'torso_drawn'), puffed = torso.children.find((c) => c.name === 'torso_puffed');
  assert.deepStrictEqual(drawn.pivot, torso.pivot); assert.deepStrictEqual(puffed.pivot, torso.pivot);
  assert.strictEqual(puffed.opacity, 0, 'hidden at rest');
  assert.ok(drawn.children.length === before.children.filter((c) => c.kind !== 'part' && !c.maskName).length, 'the drawn art moved into torso_drawn');
  assert.ok(PE.runsOf(rig).has('torso') && PE.runsOf(rig).get('torso').node.name === 'torso_drawn', 'paint edits still find torso\'s paths');
  // The states: A shows the variant, B the drawing; torso's own motion is untouched.
  const setup = C.setupFor(cfgOf(), chOf());
  assert.deepStrictEqual(setup.switches.torso, { default: 'drawn', options: { drawn: ['torso_drawn'], puffed: ['torso_puffed'] } });
  const R = resolve(rig, setup, chOf().options);
  const sA = R.states.find((s) => s.name === A), sB = R.states.find((s) => s.name === B);
  assert.strictEqual(sA.pose.torso_puffed.opacity, 1); assert.strictEqual(sA.pose.torso_drawn.opacity, 0);
  assert.strictEqual(sB.pose.torso_puffed.opacity, 0); assert.strictEqual(sB.pose.torso_drawn.opacity, 1);
  assert.ok(!sA.pose.torso || sA.pose.torso.opacity === undefined, 'the switch doesn\'t touch the part itself (or its children)');
  // Labels: the part's label and the look.
  const L = require(path.join(tmp, 'js/lib/labels')).all(rig);
  assert.strictEqual(L.torso_puffed.label, 'Torso: puffed');
  // The Parts tab doesn't list the wrappers as layers.
  const OPS = require(path.join(tmp, 'js/lib/ops'));
  const lay = JSON.stringify(OPS.layers(cfgOf(), chOf()));
  assert.ok(!lay.includes('torso_drawn') && !lay.includes('torso_puffed'));
  // It builds (SVG).
  r = rk('build', 'cat');
  assert.ok(r.ok, r.out);
  const built = fs.readFileSync(path.join(tmp, 'examples', 'build', 'cat.rigkit.js'), 'utf8');
  assert.ok(built.includes('torso_puffed') && built.includes('torso_drawn'), 'the build has both looks');

  // ---- showing the drawing in a state, dropping the variant -------------------------
  r = rk('parts', 'cat', 'variant', 'torso', 'drawn', '--state', A);
  assert.ok(r.ok, r.out);
  assert.ok(!fs.existsSync(path.join(cat, 'edits', 'poses.json')) || !(JSON.parse(fs.readFileSync(path.join(cat, 'edits', 'poses.json'), 'utf8'))[A] || {}).switches);
  r = rk('parts', 'cat', 'variant', 'torso', 'puffed', '--state', B);
  assert.ok(r.ok && / exists/.test(r.out), r.out);
  r = rk('parts', 'cat', 'variant', 'torso', 'puffed', '--drop');
  assert.ok(r.ok, r.out);
  assert.ok(!fs.existsSync(PE.svgOf(cat, 'torso_puffed')) && !PE.read(cat).parts.torso_puffed);
  assert.ok(!fs.existsSync(path.join(cat, 'edits', 'poses.json')), 'the state that showed it shows the drawing again');
  assert.ok(!torsoKids(C.readRig(chOf())).children.some((c) => c.name === 'torso_drawn'), 'no variants: no wrapper');
} finally {
  fs.rmSync(tmp, { recursive: true, force: true });
}
console.log('variants: ok');
