// Gaits with planted feet (gait.js, the topdown preset) and `rigkit gait`'s checks.
'use strict';
const assert = require('assert');
const path = require('path');
const G = require('../js/lib/gait');
const M = require('../js/lib/motion');
const C = require('../js/lib/gaitcheck');
const { load } = require('../js/lib/config');
const topdown = require('../js/presets/topdown');

// One foot: straight and steady while it's down, at the ground's speed when it
// leaves and lands, lifted only in the air.
{
  const o = { sweep: 6, stance: 0.6, lift: 2 };
  const at = (u) => G.foot(u, o);
  const v = (u, d = 1e-4) => (at(u + d).along - at(u).along) / d;
  assert.ok(Math.abs(at(0).along - 6) < 1e-9 && Math.abs(at(0.6 - 1e-9).along + 6) < 1e-6, 'down: from +sweep to -sweep');
  for (const u of [0.05, 0.3, 0.55]) assert.ok(Math.abs(v(u) + 20) < 1e-3 && at(u).lift === 0, 'down: one speed, no lift');
  assert.ok(Math.abs(v(0.6 + 1e-4) + 20) < 0.5 && Math.abs(v(1 - 2e-4) + 20) < 0.5, 'leaves and lands at the ground speed');
  assert.ok(at(0.8).lift > 1.5, 'lifted mid-air');
  const keys = G.cycle(40, (u) => at(u).along);
  assert.strictEqual(keys.length, 41);
  assert.strictEqual(keys[0].v, keys[40].v, 'loops without a jump');
  assert.ok(keys.every((k) => k.ease === 'linear'));
}

// lag: the same loop later.
{
  const l = M.lag(M.swing(1, 0, 10), 0.25);
  assert.strictEqual(l[0].v, 5);
  assert.strictEqual(l[l.length - 1].v, 5);
  assert.strictEqual(M.lag(3, 0.1, { gain: 2 }), 6);
}

// The topdown preset: every view travels the same, and `step` sets the ground.
{
  const P = topdown.poses({ stride: 7, swing: 33, step: 20 });
  assert.strictEqual(P.walk.ground, 40);
  assert.strictEqual(P.run.ground, 50);
  assert.strictEqual(topdown.poses({ stride: 7 }).walk.ground, undefined);
  for (const p of ['footL', 'uFootL', 'sFootN', 'armL', 'uArmR', 'sArmN', 'body', 'sHead']) assert.ok(P.walk.parts[p], p);
}

// rigkit gait on the bundled examples.
const root = path.join(__dirname, '..');
const cfg = load(path.join(root, 'rigkit.config.js'));
const scout = cfg.characters.find((c) => c.name === 'scout');
{
  const r = C.analyse(cfg, scout);
  const kinds = new Set(r.findings.map((f) => f.kind));
  for (const k of ['skate', 'airborne', 'arms', 'facing', 'feet-turn']) assert.ok(!kinds.has(k), `scout: no ${k}: ${JSON.stringify(r.findings.filter((f) => f.kind === k))}`);
  assert.ok(kinds.has('ground'), 'without step it says how far the feet carry the character');
}
// With step, the feet match the ground in every view.
{
  const ch = { ...scout, poses: () => topdown.poses({ step: 10 }) };
  const r = C.analyse(cfg, ch);
  assert.deepStrictEqual(r.findings.filter((f) => /skate|ground|airborne|arms/.test(f.kind)), [], JSON.stringify(r.findings));
  assert.ok(r.info.some((i) => /walk, side view: planted feet carry the character 20\.0/.test(i)), r.info.join('\n'));
}
// A sine walk (eased feet, arms with the same-side foot) and a wrong ground are caught.
{
  const sine = () => ({
    ...topdown.poses({ stride: 3 }),
    walk: { frames: 40, loop: true, ground: 60, parts: {
      sFootN: { x: M.swing(1, 4, -4), y: M.swing(2, 0, -1.5) }, sFootF: { x: M.swing(1, -4, 4), y: M.swing(2, -1.5, 0) },
      sArmN: { rot: M.swing(1, -30, 30) }, sArmF: { rot: M.swing(1, 30, -30) },
      footL: { y: M.swing(1, -3, 2) }, footR: { y: M.swing(1, -3, 2, 0.5) }, uFootL: { y: M.swing(1, -3, 2) }, uFootR: { y: M.swing(1, -3, 2, 0.5) },
    } },
  });
  const r = C.analyse(cfg, { ...scout, poses: sine }, { states: ['walk'] });
  const kinds = r.findings.map((f) => f.kind);
  assert.ok(kinds.includes('skate'), 'eased feet');
  assert.ok(kinds.includes('arms'), 'arm with the same-side foot');
  assert.ok(r.findings.some((f) => /travels 60/.test(f.text)), 'feet against the ground: ' + JSON.stringify(r.findings.map((f) => f.text)));
  assert.ok(C.report([r]).includes('fix:'));
}
// Eight directions (issue #55): diagonal views measured along their direction,
// and a view with no known direction reported, not skipped.
{
  const fs = require('fs'), os = require('os');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rigkit-gait8-'));
  const rig = JSON.parse(fs.readFileSync(scout.rig, 'utf8'));
  // downRight: the down view moved diagonally (its feet keyed along x and y); dr: no direction.
  const clone = (n, pre) => { const c = JSON.parse(JSON.stringify(n)); const ren = (x) => { if (x.kind === 'part') { x.name = pre + x.name; (x.children || []).forEach(ren); } }; ren(c); return c; };
  rig.views.downRight = clone(rig.views.down, 'dr_');
  rig.views.dr = clone(rig.views.down, 'q_');
  const file = path.join(dir, 'scout.rig.json');
  fs.writeFileSync(file, JSON.stringify(rig));
  const diag = (keys) => keys.map((k) => ({ ...k, v: k.v / Math.SQRT2 }));
  const poses = () => {
    const P = topdown.poses({ step: 10 });
    for (const st of ['walk', 'run']) for (const f of ['footL', 'footR']) {
      const y = P[st].parts[f].y;
      P[st].parts['dr_' + f] = { x: diag(y), y: diag(y) };
      P[st].parts['q_' + f] = { y };
    }
    return P;
  };
  const inputs = { facing: { type: 'number', default: 0, views: [{ view: 'down' }, { view: 'up' }, { view: 'side' }, { view: 'side', mirror: true }, { view: 'downRight' }, { view: 'downRight', mirror: true }, { view: 'dr' }] } };
  const ch = { ...scout, rig: file, poses, inputs };
  const r = C.analyse(cfg, ch, { states: ['walk'] });
  assert.deepStrictEqual(r.coverage.walk, { checked: ['down', 'up', 'side', 'downRight'], unknown: ['dr'] }, JSON.stringify(r.coverage));
  assert.ok(r.findings.some((f) => f.kind === 'coverage' && /dr view/.test(f.where)), 'the unknown view is reported');
  assert.ok(r.info.some((i) => /walk, downRight view: planted feet carry the character 20\.0/.test(i)), r.info.join('\n'));
  assert.ok(!r.findings.some((f) => /downRight/.test(f.where) && f.kind === 'skate'), JSON.stringify(r.findings.filter((f) => /downRight/.test(f.where))));
  // Told its direction, dr is checked; told the wrong one, its feet drift sideways.
  const r2 = C.analyse(cfg, { ...ch, options: { ...(ch.options || {}), gait: { axes: { dr: [1, 1] } } } }, { states: ['walk'] });
  assert.ok(r2.coverage.walk.checked.includes('dr') && !r2.findings.some((f) => f.kind === 'coverage'));
  assert.ok(r2.findings.some((f) => /dr view/.test(f.where) && /sideways/.test(f.text)), 'feet moving down the screen, checked along a diagonal, drift: ' + JSON.stringify(r2.findings.map((f) => f.where + ' ' + f.text)));
  fs.rmSync(dir, { recursive: true, force: true });
}
console.log('gait: ok');
