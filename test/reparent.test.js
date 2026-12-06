// Parents (edits/parts.json "parents"): `rigkit parts <char> parent <part> <new>`
// moves a part, with its subtree, under another part of its view. Its rest
// placement and pivot stay, it moves with its new parent, and it keeps its old
// drawing slot (a draw rule the build makes). The case: the cat's side tail,
// a sibling of the torso, should follow the torso when it tips.
// On a temporary copy of the repo (the example cat).
//   node test/reparent.test.js
'use strict';
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const ROOT = path.join(__dirname, '..');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'rigkit-parent-'));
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
const find = (root, name) => { if (root.name === name) return root; for (const c of root.children) if (c.kind === 'part') { const h = find(c, name); if (h) return h; } return null; };

try {
  let { rig } = load();
  const orig = JSON.parse(JSON.stringify(rig));
  const side0 = kids(orig.views.side);
  assert.ok(side0.includes('sTail') && side0.includes('sTorso') && side0.includes('sLegF'), side0.join());
  const tail0 = find(orig.views.side, 'sTail');

  // 1. The move: saved, and said.
  let r = rk('parts', 'cat', 'parent', 'sTail', 'sTorso');
  assert.ok(r.ok, r.out);
  assert.ok(/sTail is now a child of sTorso \(was sRig\).*drawn where it was/.test(r.out), r.out);
  assert.deepStrictEqual(PE.read(charDir).parents, { sTail: 'sTorso' });
  assert.ok(!PE.read(charDir).drawRules, 'the slot-keeping rule is the build\'s, not saved');

  // 2. The tree: a follow group of the torso in the tail's old slot, so it's
  // drawn where it was (behind the far leg) and moves with the torso.
  ({ rig } = load());
  let side = rig.views.side;
  const at0 = side0.indexOf('sTail');
  const now = kids(side);
  assert.deepStrictEqual(now, side0.map((n) => (n === 'sTail' ? 'sTorso-for-sTail' : n)), now.join());
  assert.ok(now.indexOf('sTorso-for-sTail') < now.indexOf('sLegF'), 'still behind sLegF');
  const f = side.children.find((c) => c.name === 'sTorso-for-sTail');
  assert.strictEqual(f.follows, 'sTorso');
  assert.deepStrictEqual(f.pivot, find(side, 'sTorso').pivot);
  assert.deepStrictEqual(kids(f), ['sTail']);
  // Rest pose unchanged: the same shapes and pivot (the rig is in stage units).
  assert.deepStrictEqual(find(side, 'sTail'), tail0);
  assert.strictEqual(at0, now.indexOf('sTorso-for-sTail'));

  // 3. Motion: the tail's group plays the torso's channels in every state.
  const { cfg, ch } = load();
  const setup = C.setupFor(cfg, ch);
  const R = resolve(rig, setup, ch.options);
  let moved = 0;
  for (const s of R.states) {
    assert.deepStrictEqual(s.full['sTorso-for-sTail'], s.full.sTorso, `state ${s.name}`);
    if (s.full.sTorso && Object.keys(s.full.sTorso).length) moved++;
  }
  assert.ok(moved > 0, 'the side torso moves in some states (else this proves nothing)');
  const art = SVG.build(rig, setup, ch, null);
  const text = typeof art === 'string' ? art : JSON.stringify(art);
  assert.ok(text.indexOf('p-sTorso-for-sTail') >= 0 && text.indexOf('p-sTorso-for-sTail') < text.indexOf('p-sLegF'), 'drawn behind the far leg');

  // 4. The studio's own layout saves keep it; the build and the layers list take it.
  OPS.saveLayout(charDir, OPS.layoutOf(charDir).layout);
  assert.deepStrictEqual(PE.read(charDir).parents, { sTail: 'sTorso' });
  r = rk('build', 'cat');
  assert.ok(r.ok, r.out);
  r = rk('parts', 'cat', 'list', '--view', 'side');
  assert.ok(/sTorso-for-sTail\n\s+sTail/.test(r.out), r.out);

  const snapshot = fs.readFileSync(PE.fileOf(charDir), 'utf8');

  // 5. Draw rules on a moved part: its own rule wins over the kept slot.
  r = rk('parts', 'cat', 'order', 'sTail', '--after', 'sLegF');
  assert.ok(r.ok && /draw rule: sTail above sLegF .*moves with sTorso/.test(r.out), r.out);
  ({ rig } = load());
  side = rig.views.side;
  assert.ok(kids(side).indexOf('sTorso-for-sTail') === kids(side).indexOf('sLegF') + 1, kids(side).join());
  r = rk('parts', 'cat', 'order', 'sTail', '--before', 'sLegF');
  assert.ok(r.ok, r.out);
  ({ rig } = load());
  assert.ok(kids(rig.views.side).indexOf('sTorso-for-sTail') === kids(rig.views.side).indexOf('sLegF') - 1, kids(rig.views.side).join());
  // ...and a plain restack keeps it inside its new parent.
  r = rk('parts', 'cat', 'order', 'sTail', '--back');
  assert.ok(r.ok, r.out);
  assert.deepStrictEqual(PE.read(charDir).drawRules, { sTail: { inside: true } });
  ({ rig } = load());
  assert.ok(!kids(rig.views.side).includes('sTorso-for-sTail'));
  assert.ok(kids(find(rig.views.side, 'sTorso')).includes('sTail'));
  assert.deepStrictEqual(find(rig.views.side, 'sTail'), tail0);
  // Moving it again goes back to keeping its slot.
  r = rk('parts', 'cat', 'parent', 'sTail', 'sTorso');
  assert.ok(r.ok, r.out);
  assert.ok(!(PE.read(charDir).drawRules || {}).sTail, 'the "inside" rule is dropped');
  // Another part's draw rule can target the moved part.
  r = rk('parts', 'cat', 'order', 'sLegN', '--before', 'sTail');
  assert.ok(r.ok, r.out);
  ({ rig } = load());
  assert.ok(kids(rig.views.side).includes('sRig-for-sLegN') || kids(rig.views.side).includes('sLegN'), 'still in the rig');
  fs.writeFileSync(PE.fileOf(charDir), snapshot); // back to just the move

  // 6. Nonsense is refused.
  r = rk('parts', 'cat', 'parent', 'sTail', 'sTail');
  assert.ok(!r.ok && /under itself/.test(r.out), r.out);
  r = rk('parts', 'cat', 'parent', 'sTorso', 'sArmF');
  assert.ok(!r.ok && /own children/.test(r.out), r.out);
  r = rk('parts', 'cat', 'parent', 'sTail', 'nope');
  assert.ok(!r.ok && /no part "nope"/.test(r.out), r.out);
  r = rk('parts', 'cat', 'parent', 'nope', 'sTorso');
  assert.ok(!r.ok && /no part "nope"/.test(r.out), r.out);
  r = rk('parts', 'cat', 'parent', 'sTail', 'torso');
  assert.ok(!r.ok && /view/.test(r.out), r.out);
  r = rk('parts', 'cat', 'parent', 'sTail');
  assert.ok(!r.ok && /--clear/.test(r.out), r.out);
  // The build skips a bad entry written by hand, and says why.
  const warns = [];
  PE.apply(orig, charDir, (m) => warns.push(m), { parts: {}, parents: { sTorso: 'sArmF', sTail: 'torso', sLegF: 'gone' } });
  assert.strictEqual(warns.length, 3, warns.join('\n'));
  assert.ok(/inside sTorso/.test(warns[0]) && /different views/.test(warns[1]) && /gone isn't in this rig/.test(warns[2]), warns.join('\n'));

  // 7. Renaming follows it, in both directions.
  r = rk('parts', 'cat', 'rename', 'sTorso', 'sBody');
  assert.ok(r.ok, r.out);
  assert.deepStrictEqual(PE.read(charDir).parents, { sTail: 'sBody' });
  ({ rig } = load());
  const grp = rig.views.side.children.find((c) => c.kind === 'part' && kids(c).includes('sTail'));
  assert.ok(grp && grp.follows === 'sBody', `still moving with the renamed torso: ${kids(rig.views.side)}`);
  r = rk('build', 'cat'); // the follow group follows the new name (it used to break the build)
  assert.ok(r.ok, r.out);
  r = rk('parts', 'cat', 'rename', 'sBody', 'sTorso');
  assert.ok(r.ok, r.out);

  // 8. Up into a part that already held it: right after the branch it left.
  r = rk('parts', 'cat', 'parent', 'sForeF', 'sTorso');
  assert.ok(r.ok, r.out);
  ({ rig } = load());
  const torso = find(rig.views.side, 'sTorso');
  assert.strictEqual(kids(torso)[kids(torso).indexOf('sArmF') + 1], 'sForeF', kids(torso).join());
  assert.deepStrictEqual(find(rig.views.side, 'sForeF'), find(orig.views.side, 'sForeF'));

  // 9. Clearing brings the original tree back.
  r = rk('parts', 'cat', 'parent', 'sForeF', '--clear');
  assert.ok(r.ok && /back under sArmF/.test(r.out), r.out);
  r = rk('parts', 'cat', 'parent', 'sTail', 'sRig'); // its draw.py parent: the same as --clear
  assert.ok(r.ok && /back under sRig/.test(r.out), r.out);
  assert.ok(!PE.read(charDir).parents, JSON.stringify(PE.read(charDir)));
  ({ rig } = load());
  assert.deepStrictEqual(rig.views, orig.views);
  assert.ok(!fs.existsSync(PE.fileOf(charDir)), 'no parts edits left');

  console.log('parents: ok');
} finally {
  fs.rmSync(tmp, { recursive: true, force: true });
}
