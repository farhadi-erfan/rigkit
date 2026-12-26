// The scenario library: pictures and sounds kept once, used by several
// scenarios, replaced everywhere at once, kept while used, and carried by a
// shared scenario and the project file.
'use strict';
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const ROOT = path.join(__dirname, '..');
const mk = () => { const t = fs.mkdtempSync(path.join(os.tmpdir(), 'rigkit-media-')); fs.writeFileSync(path.join(t, 'rigkit.config.js'), "module.exports = { ...require(" + JSON.stringify(path.join(ROOT, 'js/presets/biped')) + "), out: 'rigkit-build', characters: [] };\n"); return t; };
const tmp = mk(), cfgFile = path.join(tmp, 'rigkit.config.js');
const SC = require('../js/lib/scenario'), L = require('../js/lib/medialib');
const run = async (...a) => { const out = [], log = console.log; console.log = (...x) => out.push(x.join(' ')); try { await SC.cmd([...a, '--config', cfgFile]); } finally { console.log = log; } return out.join('\n'); };
const fails = async (re, ...a) => { try { await run(...a); } catch (e) { assert.match(e.message, re); return; } throw new Error(`${a.join(' ')} should fail`); };
const svg = (c) => Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"><rect width="10" height="10" fill="${c}"/></svg>`);
const file = (n, d) => { const f = path.join(tmp, n); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, d); return f; };
const lib = path.join(tmp, 'scenarios/_library');

(async () => {
  assert.match(await run('library'), /nothing in the library/);
  const lamp = file('in/lamp.svg', svg('red'));
  assert.match(await run('library', 'add', lamp), /library:lamp\.svg/);
  await run('library', 'add', lamp); // the same again
  assert.deepStrictEqual(fs.readdirSync(lib), ['lamp.svg']);
  await run('library', 'add', file('other/lamp.svg', svg('blue'))); // another of that name
  assert.deepStrictEqual(fs.readdirSync(lib).sort(), ['lamp-2.svg', 'lamp.svg']);
  await fails(/a picture .* or a sound/, 'library', 'add', file('in/x.txt', 'x'));

  // Two scenarios use one file.
  for (const n of ['one', 'two']) { await run('new', n, '--duration', '3'); await run('effect', n, 'add', 'lamp', '--picture', 'library:lamp.svg'); }
  await run('set', 'one', '--backdrop', 'library:lamp-2.svg');
  await run('audio', 'one', 'add', 'library:' + (await (async () => { await run('library', 'add', file('in/boom.mp3', 'ID3')); return 'boom.mp3'; })()), '--at', '1');
  const one = SC.read(cfgFile, 'one');
  assert.deepStrictEqual([one.overlays[0].file, one.backdrop, one.audio[0].file], ['../_library/lamp.svg', '../_library/lamp-2.svg', '../_library/boom.mp3']);
  assert.deepStrictEqual(SC.check(cfgFile, one), []);
  assert.deepStrictEqual(SC.list(cfgFile).map((x) => x.name), ['one', 'two'], 'the library is no scenario');
  assert.ok(!fs.existsSync(path.join(tmp, 'scenarios/one')), 'nothing copied');
  assert.match(await run('library'), /lamp\.svg .*used in one, two/);
  await fails(/used in one, two/, 'library', 'rm', 'lamp.svg');
  await fails(/the library has no nope\.png/, 'effect', 'one', 'add', 'n', '--picture', 'library:nope.png');

  // The page carries it; a new version shows in both.
  const has = (n, c) => SC.html(cfgFile, SC.read(cfgFile, n)).includes(svg(c).toString('base64'));
  assert.ok(has('one', 'red') && has('two', 'red'));
  assert.match(await run('library', 'replace', 'lamp.svg', file('in/green.svg', svg('green'))), /one, two show the new one/);
  assert.ok(has('one', 'green') && has('two', 'green') && !has('two', 'red'));
  // Another type of picture: the scenarios follow its new name.
  await run('library', 'replace', 'lamp.svg', file('in/l.png', 'PNG'));
  assert.strictEqual(SC.read(cfgFile, 'two').overlays[0].file, '../_library/lamp.png');
  await fails(/is a picture/, 'library', 'replace', 'lamp.png', file('in/z.mp3', 'x'));

  // One a scenario has of its own, shared.
  await run('effect', 'two', 'add', 'sky', '--picture', file('in/sky.svg', svg('sky')));
  assert.strictEqual(SC.read(cfgFile, 'two').overlays[1].file, 'sky.svg');
  assert.deepStrictEqual(L.list(cfgFile).own.map((x) => [x.scenario, x.file]), [['two', 'sky.svg']]);
  await run('library', 'share', 'two', 'sky.svg');
  assert.strictEqual(SC.read(cfgFile, 'two').overlays[1].file, '../_library/sky.svg');
  assert.ok(!fs.existsSync(path.join(tmp, 'scenarios/two/sky.svg')));

  // Placed in another scenario, and shared as a file: only what it uses goes along.
  await run('nest', 'one', 'add', 'two');
  assert.strictEqual(path.posix.normalize('/s/one/' + SC.nestedOf(cfgFile, SC.read(cfgFile, 'one')).two.overlays[1].file), '/s/_library/sky.svg');
  await run('library', 'add', file('in/unused.svg', svg('grey')));
  const pack = SC.exportHatami(cfgFile, 'one');
  const names = require('../js/lib/golzar').entries(pack.data).files.map((f) => f.name).filter((n) => n.startsWith('library/')).sort();
  assert.deepStrictEqual(names, ['library/boom.mp3', 'library/lamp-2.svg', 'library/lamp.png', 'library/sky.svg']);
  const t2 = mk(), cfg2 = path.join(t2, 'rigkit.config.js');
  L.put(cfg2, 'sky.svg', svg('mine')); // the other project's own sky stays
  SC.importHatami(cfg2, pack.data);
  assert.strictEqual(SC.read(cfg2, 'two').overlays[1].file, '../_library/sky-2.svg');
  assert.deepStrictEqual(SC.check(cfg2, SC.read(cfg2, 'one')), []);

  // Removed when nothing uses it, and kept in the trash.
  await run('library', 'rm', 'unused.svg');
  assert.ok(!fs.existsSync(path.join(lib, 'unused.svg')));
  assert.ok(fs.readdirSync(path.join(tmp, '.rigkit/trash')).some((d) => fs.existsSync(path.join(tmp, '.rigkit/trash', d, 'unused.svg'))));

  // The project file carries the library.
  const B = require('../js/lib/barare'), made = path.join(tmp, 'p.barare'), t3 = path.join(t2, 'out');
  B.pack(tmp, made); B.unpack(made, t3);
  assert.deepStrictEqual(fs.readFileSync(path.join(t3, 'scenarios/_library/sky.svg')), svg('sky'));

  // What the assistant is told.
  const say = require('../js/lib/scenarioassist').prompt({ scenario: SC.read(cfgFile, 'one'), characters: [], others: [], media: L.list(cfgFile).shared }, 'hi');
  assert.ok(say.includes('../_library/sky.svg: picture') && say.includes('../_library/boom.mp3: sound'));
  for (const t of [tmp, t2]) fs.rmSync(t, { recursive: true, force: true });
  console.log('media library ok');
})().catch((e) => { console.error(e); process.exit(1); });
