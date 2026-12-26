// Scenarios inside scenarios, and sharing a scenario as a .hatami: placing one
// (and refusing loops), what the player makes of it (moved, scaled, shifted,
// shown only for its stretch), exports carrying the inner ones, and importing
// with taken names renamed and the project's own characters reused, and
// stand-ins for characters a file left out.
'use strict';
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const ROOT = path.join(__dirname, '..');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'rigkit-hatami-'));
fs.cpSync(ROOT, tmp, { recursive: true, filter: (f) => !/[/\\](\.git|node_modules|\.rigkit|rigkit-verify|rigkit-render|mocap|scenarios)([/\\]|$)/.test(f) });
const cfgFile = path.join(tmp, 'rigkit.config.js');
const SC = require(path.join(tmp, 'js/lib/scenario'));
const G = require(path.join(tmp, 'js/lib/golzar'));
global.window = global;
require(path.join(tmp, 'js/runtime/scenario.js'));
const run = async (...a) => { const out = [], log = console.log; console.log = (...x) => out.push(x.join(' ')); try { await SC.cmd([...a, '--config', cfgFile]); } finally { console.log = log; } return out.join('\n'); };
const fails = async (re, ...a) => { try { await run(...a); } catch (e) { assert.match(e.message, re); return; } throw new Error(`${a.join(' ')} should fail`); };

(async () => {
  // An inner scenario: scout walking across, a caption, a fade on the screen.
  await run('new', 'inner', '--duration', '4', '--width', '1000', '--height', '500');
  await run('actor', 'inner', 'add', 'scout', '--x', '500', '--y', '400');
  let s = SC.read(cfgFile, 'inner');
  s = SC.apply(s, { do: 'key', target: 'scout', prop: 'x', t: 0, value: 500 });
  s = SC.apply(s, { do: 'key', target: 'scout', prop: 'x', t: 4, value: 900 });
  s = SC.apply(s, { do: 'caption', t: 1, text: 'hello', dur: 2 });
  SC.write(cfgFile, s);

  // Placed in an outer one: its 1s to 3s, from 5s, centred on (1000, 500), at twice the size.
  await run('new', 'outer', '--duration', '10', '--width', '2000', '--height', '1000');
  assert.match(await run('nest', 'outer', 'add', 'inner', '--at', '5', '--from', '1', '--to', '3', '--scale', '2'), /placed inner at 5s/);
  await fails(/would make a loop/, 'nest', 'inner', 'add', 'outer');
  await fails(/no scenario called nope/, 'nest', 'outer', 'add', 'nope');
  assert.match(await run('show', 'outer'), /inner: the scenario inner at 5s, its 1s to 3s/);
  assert.deepStrictEqual(SC.check(cfgFile, SC.read(cfgFile, 'outer')).filter((w) => !/built/.test(w)), []);

  // What the player makes of it.
  const outer = SC.read(cfgFile, 'outer');
  const flat = rigkit.scenario.expand({ ...outer, nested: SC.nestedOf(cfgFile, outer) });
  const a = flat.actors.find((x) => x.id === 'inner/scout');
  assert.deepStrictEqual(a.span, [5, 7], 'shown from 5s for two seconds');
  assert.strictEqual(a.scale, 2);
  const xAt6 = rigkit.scenario.sample(a.keys.x, 6, a.x);   // the inner's 2s: x 700 there, so 1000 + 2*(700-500)
  assert.ok(Math.abs(xAt6 - 1400) < 1e-6, `x at 6s is ${xAt6}`);
  assert.deepStrictEqual(flat.captions.map((c) => [c.t, c.dur, c.text]), [[5, 2, 'hello']], 'the caption cut to the stretch');
  assert.ok(!flat.nested && !flat.nests.length);

  // A saved scenario never keeps the inner ones.
  SC.write(cfgFile, { ...outer, nested: { inner: SC.read(cfgFile, 'inner') } });
  assert.ok(!('nested' in JSON.parse(fs.readFileSync(SC.fileOf(cfgFile, 'outer'), 'utf8'))));
  // The exported page carries them (it inlines the built art: a stand-in where nothing is built, as on CI).
  { const out = require(path.join(tmp, 'js/lib/config')).load(cfgFile).out, f = path.join(out, 'scout.rigkit.js');
    if (!fs.existsSync(f)) { fs.mkdirSync(out, { recursive: true }); fs.writeFileSync(f, '/* stand-in */'); } }
  assert.match(SC.html(cfgFile, SC.read(cfgFile, 'outer'), { embed: true }), /"nested":\{"inner":/);

  // Sharing: with its characters by default, without when asked.
  const file = path.join(tmp, 'outer.hatami');
  assert.match(await run('export', 'outer', '--hatami', file), /inner inside, with scout/);
  const pk = G.entries(fs.readFileSync(file));
  assert.strictEqual(pk.kind, 'hatami');
  assert.deepStrictEqual(pk.files.map((f) => f.name).filter((n) => /\.json$|golzar$/.test(n)).sort(), ['characters/scout.golzar', 'hatami.json', 'scenarios/inner.json', 'scenarios/outer.json']);
  const lean = SC.exportHatami(cfgFile, 'outer', { characters: false });
  assert.deepStrictEqual(lean.manifest.carried, []);
  assert.ok(!G.entries(lean.data).files.some((f) => /golzar$/.test(f.name)));

  // Into the same project: both names are taken, so both are renamed and the outer follows; scout is the project's own.
  const r = JSON.parse(await run('import', file, '--json'));
  assert.strictEqual(r.main, 'outer-2');
  assert.deepStrictEqual(r.renamed, { outer: 'outer-2', inner: 'inner-2' });
  assert.deepStrictEqual(r.characters, [{ name: 'scout', how: 'yours' }]);
  assert.strictEqual(SC.read(cfgFile, 'outer-2').nests[0].scenario, 'inner-2');
  await fails(/called outer already/, 'import', file, '--id', 'outer');

  // The wrong kind of file, and a newer format.
  fs.writeFileSync(path.join(tmp, 'x.hatami'), G.pack([{ name: 'a.json', data: '{}' }], { kind: 'ezati' }));
  await fails(/\.ezati file, not a scenario/, 'import', path.join(tmp, 'x.hatami'));
  fs.writeFileSync(path.join(tmp, 'n.hatami'), G.pack([{ name: 'hatami.json', data: JSON.stringify({ hatami: 99 }) }], { kind: 'hatami' }));
  await fails(/newer rigkit/, 'import', path.join(tmp, 'n.hatami'));

  // Removing the placed one.
  await run('nest', 'outer', 'rm', 'inner');
  assert.deepStrictEqual(SC.read(cfgFile, 'outer').nests, []);

  // Without its characters, into a project that doesn't have scout: a stand-in
  // under scout's key, already playing the animations the scenarios play.
  assert.deepStrictEqual(lean.manifest.standIns, ['scout']);
  assert.ok(G.entries(lean.data).files.some((f) => f.name === 'stand-ins/scout.ezati'));
  const P = require(path.join(tmp, 'js/lib/project'));
  P.removeCharacter(cfgFile, 'scout');
  const li = SC.importHatami(cfgFile, lean.data, { as: 'lean' });
  const si = li.characters.find((c) => c.name === 'scout');
  assert.strictEqual(si.how, 'stand-in', JSON.stringify(li));
  assert.ok(si.states.length > 0 && !li.missing.length, JSON.stringify(si));
  assert.strictEqual(P.read(cfgFile).characters.scout.standIn, true);
  const cfg2 = require(path.join(tmp, 'js/lib/config')).load(cfgFile);
  assert.ok(cfg2.characters.some((c) => c.name === 'scout'));
  const N = require(path.join(tmp, 'js/lib/naming'));
  assert.strictEqual(N.all({ cfg: cfg2, cfgFile }).character.find((c) => c.key === 'scout').label, 'Scout (stand-in)');
  assert.ok(li.notes.some((n) => /stand-in/.test(n)));

  // Replaced everywhere it plays, the stand-in goes; until then, and once drawn on, it stays.
  const sc = require('child_process'), cli = (...a) => sc.spawnSync(process.execPath, [path.join(tmp, 'bin/rigkit.js'), 'scenario', ...a, '--config', cfgFile], { encoding: 'utf8' });
  assert.strictEqual(SC.spareStandIn(cfgFile, 'scout'), null, 'still playing');
  assert.strictEqual(SC.spareStandIn(cfgFile, 'cat'), null, 'not a stand-in');
  const slots = SC.list(cfgFile).flatMap((x) => SC.read(cfgFile, x.name).actors.filter((a) => a.character === 'scout').map((a) => [x.name, a.id]));
  assert.ok(slots.length > 0);
  const draw = path.join(path.dirname(cfg2.characters.find((c) => c.name === 'scout').rig), 'draw.py'), was = fs.readFileSync(draw, 'utf8');
  for (const [i, [n, id]] of slots.entries()) {
    const o = cli('actor', n, 'replace', id, 'cat');
    assert.strictEqual(o.status, 0, o.stderr);
    const last = i === slots.length - 1;
    assert.strictEqual(/taken out of the project/.test(o.stdout), last, o.stdout);
    assert.strictEqual(require('child_process').execFileSync(process.execPath, ['-e', `process.stdout.write(String(require(${JSON.stringify(path.join(tmp, 'js/lib/config'))}).load(${JSON.stringify(cfgFile)}).characters.some((c) => c.name === 'scout')))`], { encoding: 'utf8' }), String(!last));
  }
  assert.ok(was.length && !fs.existsSync(draw), 'its folder went to the trash');

  fs.rmSync(tmp, { recursive: true, force: true });
  console.log('hatami: ok');
})().catch((e) => { console.error(e); process.exit(1); });
