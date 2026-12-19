// Scenarios: several characters on one stage on a timeline (scenarios/<name>.json),
// edited by the studio, the CLI and the agent tool through the same operations.
'use strict';
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const SC = require('../js/lib/scenario');
require('../js/runtime/scenario.js');
const RT = globalThis.rigkit.scenario;

// Keys ease between values; strings step; before the first and after the last hold.
assert.strictEqual(RT.sample([], 1, 7), 7);
assert.strictEqual(RT.sample([[1, 10], [3, 30, 'linear']], 0, 0), 10);
assert.strictEqual(RT.sample([[1, 10, 'linear'], [3, 30]], 2, 0), 20);
assert.strictEqual(RT.sample([[1, 10, 'hold'], [3, 30]], 2.9, 0), 10);
assert.strictEqual(RT.sample([[1, 10], [3, 30]], 5, 0), 30);
assert.strictEqual(RT.sample([[0, 'a'], [1, 'b']], 0.5, 0), 'a');
assert.ok(RT.EASES.includes('back'));

// Operations.
let s = SC.blank('joke', { duration: 6 });
s = SC.apply(s, { do: 'actor-add', character: 'tri', state: 'idle' });
assert.strictEqual(s.actors[0].id, 'tri');
assert.deepStrictEqual(s.actors[0].clips, [{ t: 0, state: 'idle' }]);
assert.throws(() => SC.apply(s, { do: 'actor-add', character: 'tri' }), /already/);
s = SC.apply(s, { do: 'actor-add', character: 'tri', id: 'tri-2', x: 300 });
s = SC.apply(s, { do: 'clip', actor: 'tri', t: 2, state: 'wave' });
s = SC.apply(s, { do: 'clip-move', actor: 'tri', from: 2, t: 2.5 });
assert.deepStrictEqual(s.actors[0].clips.map((c) => c.t), [0, 2.5]);
s = SC.apply(s, { do: 'key', target: 'tri', prop: 'x', t: 3, value: 900, ease: 'back' });
s = SC.apply(s, { do: 'key', target: 'tri', prop: 'x', t: 1, value: 500 });
assert.deepStrictEqual(s.actors[0].keys.x, [[1, 500], [3, 900, 'back']]);
s = SC.apply(s, { do: 'key', target: 'tri', prop: 'lookX', t: 1, value: 'true' });
assert.deepStrictEqual(s.actors[0].inputs.lookX, [[1, true]], 'a name that isn\'t a place is one of its inputs');
s = SC.apply(s, { do: 'key', target: 'camera', prop: 'zoom', t: 4, value: 1.5 });
assert.throws(() => SC.apply(s, { do: 'key', target: 'camera', prop: 'spin', t: 4, value: 1 }), /camera/);
assert.throws(() => SC.apply(s, { do: 'key', target: 'tri', prop: 'x', t: 'soon', value: 1 }), /number/);
s = SC.apply(s, { do: 'unkey', target: 'tri', prop: 'x', t: 1 });
assert.deepStrictEqual(s.actors[0].keys.x, [[3, 900, 'back']]);
// A batch is one change (one undo in the studio).
s = SC.apply(s, { do: 'batch', ops: [{ do: 'marker', t: 2, name: 'hello' }, { do: 'caption', t: 2, text: 'Hi', dur: 1.5 }] });
assert.strictEqual(s.markers[0].name, 'hello');
assert.strictEqual(s.captions[0].text, 'Hi');
s = SC.apply(s, { do: 'shift', t: 2, by: 1 });
assert.strictEqual(s.markers[0].t, 3, 'shift moves everything from t on');
assert.strictEqual(s.actors[0].clips[1].t, 3.5);
assert.strictEqual(s.actors[0].clips[0].t, 0, 'and leaves what comes before');
s = SC.apply(s, { do: 'actor-set', id: 'tri-2', values: { id: 'twin', flip: 'true' } });
assert.strictEqual(s.actors[1].id, 'twin');
assert.strictEqual(s.actors[1].flip, true);
s = SC.apply(s, { do: 'actor-move', id: 'twin', by: -1 });
assert.strictEqual(s.actors[0].id, 'twin');
s = SC.apply(s, { do: 'actor-rm', id: 'twin' });
assert.strictEqual(s.actors.length, 1);
assert.throws(() => SC.apply(s, { do: 'set', values: { colour: 'red' } }), /setting/);
// An actor can turn round: flip is a key that switches (no ease), true or false.
s = SC.apply(s, { do: 'key', target: 'tri', prop: 'flip', t: 1, value: 'true', ease: 'out' });
s = SC.apply(s, { do: 'key', target: 'tri', prop: 'flip', t: 2, value: false });
assert.deepStrictEqual(s.actors[0].keys.flip, [[1, true], [2, false]], 'flip keys are true/false and carry no ease');
// The backdrop can be placed: x, y, width, height, from text or an object; empty fills the frame.
s = SC.apply(s, { do: 'set', values: { backdropBox: '10, -20, 1200, 1200' } });
assert.deepStrictEqual(s.backdropBox, { x: 10, y: -20, width: 1200, height: 1200 });
s = SC.apply(s, { do: 'set', values: { backdropBox: { x: 0, y: 0, width: 5, height: 5 } } });
assert.strictEqual(s.backdropBox.width, 5);
assert.throws(() => SC.apply(s, { do: 'set', values: { backdropBox: '1, 2, 3' } }), /x, y, width, height/);
s = SC.apply(s, { do: 'set', values: { backdropBox: '' } });
assert.strictEqual(s.backdropBox, null);

// Effects (overlays): pictures, text and boxes, keyed like actors.
s = SC.apply(s, { do: 'overlay-add', id: 'burst', file: 'burst.svg', values: { x: 900, y: 400, width: 300 } });
assert.throws(() => SC.apply(s, { do: 'overlay-add', id: 'tri' }), /already/, 'effects and actors share names');
s = SC.apply(s, { do: 'overlay-add', id: 'fade', screen: true });
const fade = s.overlays.find((o) => o.id === 'fade');
assert.deepStrictEqual([fade.fill, fade.width, fade.height, fade.screen, fade.z], ['#000000', 1920, 1080, true, 0], 'a bare effect is a black box over the whole screen');
s = SC.apply(s, { do: 'overlay-add', id: 'bubble', values: { text: '#@!', size: '40', radius: '50%' } });
assert.strictEqual(s.overlays[2].size, 40);
assert.strictEqual(s.overlays[2].radius, '50%');
s = SC.apply(s, { do: 'key', target: 'bubble', prop: 'text', t: 2, value: '&$!' });
assert.deepStrictEqual(s.overlays[2].keys.text, [[0, '#@!', 'hold'], [2, '&$!']], 'the first key keeps the old value until then');
s = SC.apply(s, { do: 'key', target: 'burst', prop: 'scale', t: 1, value: 2, ease: 'back' });
assert.deepStrictEqual(s.overlays[0].keys.scale, [[1, 2, 'back']], 'nothing to keep when it had no value');
assert.throws(() => SC.apply(s, { do: 'key', target: 'burst', prop: 'spin', t: 1, value: 2 }), /effect has/);
s = SC.apply(s, { do: 'overlay-set', id: 'bubble', values: { id: 'balloon', color: 'red', screen: 'true' } });
assert.strictEqual(s.overlays[2].id, 'balloon');
assert.strictEqual(s.overlays[2].screen, true);
s = SC.apply(s, { do: 'shift', t: 1.5, by: 1 });
assert.strictEqual(s.overlays[2].keys.text[1][0], 3, 'shift moves effect keys too');
s = SC.apply(s, { do: 'overlay-rm', id: 'fade' });
assert.deepStrictEqual(s.overlays.map((o) => o.id), ['burst', 'balloon']);
assert.deepStrictEqual(SC.normalize({ actors: [] }, 'x').overlays, [], 'older scenarios have none');

// The CLI on a scratch project: files, old copies, checks, the one-page export.
const K = path.resolve(__dirname, '..');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'rigkit-scenario-'));
const cfgFile = path.join(tmp, 'rigkit.config.js');
fs.writeFileSync(cfgFile, `module.exports = { ...require(${JSON.stringify(path.join(K, 'js/presets/biped'))}), characters: [], out: 'build' };\n`);
require('../js/lib/newchar').create(cfgFile, { name: 'tri' });
const run = async (...a) => {
  const out = [], log = console.log;
  console.log = (...x) => out.push(x.join(' '));
  try { await SC.cmd([...a, '--config', cfgFile]); } finally { console.log = log; }
  return out.join('\n');
};
(async () => {
  await run('new', 'intro', '--duration', '4', '--width', '1080', '--height', '1080');
  await assert.rejects(run('new', 'intro'), /already/);
  await assert.rejects(run('new', 'Bad Name'), /lowercase/);
  await run('actor', 'intro', 'add', 'tri', '--x', '540');
  await run('clip', 'intro', 'tri', '1', 'wave');
  await run('key', 'intro', 'tri', 'x', '2', '800', '--ease', 'out');
  assert.match(await run('clip', 'intro', 'tri', '3', 'moonwalk'), /note: .*no animation called moonwalk/, 'an unknown animation is noted when saved');
  await run('clip', 'intro', 'tri', '3', '-');
  await assert.rejects(run('key', 'intro', 'tri', 'x', '2', '800', '--bogus', '1'), /bogus/);
  const shown = JSON.parse(await run('show', 'intro', '--json')).scenario;
  assert.strictEqual(shown.width, 1080);
  assert.deepStrictEqual(shown.actors[0].clips.map((c) => c.state), ['idle', 'wave']);
  assert.deepStrictEqual(shown.actors[0].keys.x, [[2, 800, 'out']]);
  assert.ok(fs.existsSync(path.join(tmp, 'scenarios', 'intro.json')));
  assert.ok(fs.readdirSync(path.join(tmp, '.rigkit', 'scenarios')).length >= 3, 'old copies are kept');
  assert.match(await run('list'), /intro\s+4s 1080x1080/);
  assert.match(await run('check', 'intro'), /isn't built/);
  // Effects from the CLI: the picture is copied into the scenario's folder and inlined in the page.
  fs.writeFileSync(path.join(tmp, 'star.svg'), '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><rect width="10" height="10"/></svg>');
  await run('effect', 'intro', 'add', 'star', '--picture', path.join(tmp, 'star.svg'), '--x', '300', '--width', '120');
  await run('effect', 'intro', 'add', 'flash', '--box', '--fill', '#ffffff', '--screen');
  await run('key', 'intro', 'flash', 'opacity', '1', '0.9', '--ease', 'hold');
  assert.ok(fs.existsSync(path.join(tmp, 'scenarios', 'intro', 'star.svg')));
  assert.match(await run('show', 'intro'), /effect star: picture star\.svg at 300,540[\s\S]*effect flash: box #ffffff .* on the screen/);
  fs.mkdirSync(path.join(tmp, 'build'), { recursive: true });
  fs.writeFileSync(path.join(tmp, 'build', 'tri.rigkit.js'), '/* stand-in art */');
  assert.match(SC.html(cfgFile, SC.read(cfgFile, 'intro')), /"file":"data:image\/svg\+xml;base64,/);
  await run('effect', 'intro', 'rm', 'star');
  assert.doesNotMatch(await run('show', 'intro'), /effect star/);
  // Removing keeps it in the trash.
  await run('new', 'spare');
  await run('rm', 'spare');
  assert.ok(!fs.existsSync(path.join(tmp, 'scenarios', 'spare.json')));
  assert.ok(fs.readdirSync(path.join(tmp, '.rigkit', 'trash')).some((f) => f.startsWith('scenario-spare')));
  // A running studio sees a change to the project's own modules (a pose table) without a restart.
  const extra = path.join(tmp, 'extra.js');
  fs.writeFileSync(extra, "module.exports = { idle: {} };\n");
  fs.writeFileSync(cfgFile, `const x = require('./extra');\nmodule.exports = { ...require(${JSON.stringify(path.join(K, 'js/presets/biped'))}), characters: [], out: 'build', extra: x };\n`);
  const C = require('../js/lib/config');
  assert.deepStrictEqual(Object.keys(C.load(cfgFile).extra), ['idle']);
  fs.writeFileSync(extra, "module.exports = { idle: {}, wave: {} };\n");
  assert.deepStrictEqual(Object.keys(C.load(cfgFile).extra), ['idle', 'wave'], 'the project\'s modules load afresh');
  fs.rmSync(tmp, { recursive: true, force: true });
  console.log('scenario: ok');
})().catch((e) => { console.error(e); process.exit(1); });
