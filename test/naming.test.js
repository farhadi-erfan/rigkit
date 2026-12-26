// Keys and labels (naming.js): renaming sets a label and nothing that refers to
// the thing changes; changing a key on purpose rewrites every use.
'use strict';
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync, spawnSync } = require('child_process');
const ROOT = path.join(__dirname, '..');
const BIN = path.join(ROOT, 'bin', 'rigkit.js');
const N = require(path.join(ROOT, 'js/lib/naming'));

// Made-up labels, keys for new things, and finding by key or label.
assert.strictEqual(N.made('walkTired'), 'Walk tired');
assert.strictEqual(N.made('sn-walk'), 'Sn walk');
assert.strictEqual(N.made('lookX'), 'Look X');
assert.strictEqual(N.keyFor('Easy Walk'), 'easy-walk');
assert.strictEqual(N.keyFor('Easy walk', ['easy-walk']), 'easy-walk-2');
assert.strictEqual(N.keyFor('پیپ'), 'item');
assert.strictEqual(N.keyFor('3 cats'), 'n3-cats');
const L = [{ key: 'walk', label: 'Stroll' }, { key: 'run', label: 'Run' }, { key: 'jog', label: 'run' }];
assert.strictEqual(N.resolve('walk', L), 'walk');
assert.strictEqual(N.resolve('stroll', L), 'walk');
assert.throws(() => N.resolve('run ', [{ key: 'a', label: 'Run' }, { key: 'b', label: 'run' }]), /several/);
assert.strictEqual(N.resolve('run', L), 'run', 'a key wins over a label');
assert.throws(() => N.resolve('nope', L), /no thing "nope"/);

// A copy of the examples, with rigkit's code beside it.
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'rigkit-naming-'));
fs.cpSync(path.join(ROOT, 'examples'), path.join(tmp, 'examples'), { recursive: true, filter: (f) => !/\/build(\/|$)/.test(f) && !/\/edits(\/|$)/.test(f) });
fs.copyFileSync(path.join(ROOT, 'rigkit.config.js'), path.join(tmp, 'rigkit.config.js'));
for (const d of ['js', 'python']) fs.symlinkSync(path.join(ROOT, d), path.join(tmp, d), 'dir');
fs.mkdirSync(path.join(tmp, 'node_modules')); fs.symlinkSync(ROOT, path.join(tmp, 'node_modules', 'rigkit'), 'dir');
const rk = (...a) => execFileSync(process.execPath, [BIN, ...a], { cwd: tmp, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
const fails = (...a) => { const r = spawnSync(process.execPath, [BIN, ...a], { cwd: tmp, encoding: 'utf8' }); assert.notStrictEqual(r.status, 0, a.join(' ')); return r.stderr; };
const json = (f) => JSON.parse(fs.readFileSync(path.join(tmp, f), 'utf8'));
const labels = (c) => JSON.parse(rk('labels', ...(c ? [c] : []), '--json'));
const labelOf = (all, kind, key) => all[kind].find((x) => x.key === key).label;

// Labels for every kind; the files that refer to things don't change.
rk('scenario', 'new', 'intro');
rk('scenario', 'actor', 'intro', 'add', 'scout', '--state', 'walk');
const before = fs.readFileSync(path.join(tmp, 'scenarios/intro.json'), 'utf8');
rk('label', 'state', 'scout', 'walk', 'Stroll');
rk('label', 'state', 'scout', 'Stroll', 'Easy walk'); // found by its label
rk('label', 'part', 'scout', 'armL', 'Waving arm');
rk('label', 'character', 'scout', 'سکات');
rk('label', 'expression', 'cat', 'mouth', 'The mouth');
rk('label', 'option', 'cat', 'The mouth', 'smile', 'Grin');
rk('label', 'action', 'runTo', 'Dash to');
rk('label', 'actor', 'intro', 'scout', 'Hero');
assert.strictEqual(fs.readFileSync(path.join(tmp, 'scenarios/intro.json'), 'utf8').replace(/,\s*"label": "Hero"/, ''), before, 'the scenario still plays walk; only the label was added');
rk('label', 'scenario', 'intro', 'Opening shot');
let sc = labels('scout');
assert.strictEqual(labelOf(sc, 'state', 'walk'), 'Easy walk');
assert.strictEqual(labelOf(sc, 'part', 'armL'), 'Waving arm');
assert.strictEqual(labelOf(labels('cat'), 'option', 'smile'), 'Grin');
let pj = labels();
assert.strictEqual(labelOf(pj, 'character', 'scout'), 'سکات');
assert.strictEqual(labelOf(pj, 'action', 'runTo'), 'Dash to');
assert.strictEqual(labelOf(pj, 'scenario', 'intro'), 'Opening shot');
assert.deepStrictEqual(json('examples/scout/edits/parts.json').labels._.states, { walk: 'Easy walk' });
assert.deepStrictEqual(json('rigkit.project.json').labels, { actions: { runTo: 'Dash to' } });
// An empty label goes back to the one made from the key; a label from a key no one has fails.
rk('label', 'state', 'scout', 'walk', '');
assert.strictEqual(labelOf(labels('scout'), 'state', 'walk'), 'Walk');
{ const l = (fs.existsSync(path.join(tmp, 'examples/scout/edits/parts.json')) ? json('examples/scout/edits/parts.json').labels : null) || {}; assert.ok(!l._ || !l._.states); }
assert.match(fails('label', 'state', 'scout', 'nope', 'x'), /no state "nope"/);
assert.match(fails('label', 'state', 'scout', 'walk', 'x'.repeat(41)), /at most 40/);
// The project settings check labels.
assert.throws(() => require(path.join(ROOT, 'js/lib/project')).validate({ labels: { things: {} } }), /labels.things/);

// Changing a key on purpose: every use is rewritten; keys from the project's code can't change.
assert.match(fails('rekey', 'state', 'scout', 'walk', 'stroll'), /comes from the project's code/);
rk('anim', 'scout', 'copy', 'walk', '--to', 'scout', '--as', 'wave');
rk('scenario', 'actor', 'intro', 'add', 'scout', '--id', 's2', '--state', 'wave');
rk('label', 'state', 'scout', 'wave', 'Hello');
const out = rk('rekey', 'state', 'scout', 'Hello', 'wave-hello');
assert.match(out, /poses\.json/); assert.match(out, /scenario intro/);
assert.ok(json('examples/scout/edits/poses.json')['wave-hello'] && !json('examples/scout/edits/poses.json').wave);
assert.ok(json('scenarios/intro.json').actors.find((a) => a.id === 's2').clips.some((c) => c.state === 'wave-hello'));
assert.strictEqual(labelOf(labels('scout'), 'state', 'wave-hello'), 'Hello', 'the label follows the key');
assert.match(fails('rekey', 'state', 'scout', 'wave-hello', 'idle'), /already/);
// Scenarios, actors, parts.
rk('scenario', 'new', 'reel');
rk('scenario', 'nest', 'reel', 'add', 'intro');
rk('rekey', 'scenario', 'intro', 'opening');
assert.ok(fs.existsSync(path.join(tmp, 'scenarios/opening.json')) && !fs.existsSync(path.join(tmp, 'scenarios/intro.json')));
assert.strictEqual(json('scenarios/reel.json').nests[0].scenario, 'opening', 'scenarios placing it follow');
assert.strictEqual(labelOf(labels(), 'scenario', 'opening'), 'Opening shot');
rk('rekey', 'actor', 'opening', 'scout', 'hero');
assert.ok(json('scenarios/opening.json').actors.some((a) => a.id === 'hero' && a.label === 'Hero'));
rk('rekey', 'part', 'scout', 'armL', 'armWave');
assert.strictEqual(labelOf(labels('scout'), 'part', 'armWave'), 'Waving arm');

// A character's key (charkey.js): its folder, rig, drawing code, config line,
// scenarios and labels all follow; its name stays what people saw.
rk('label', 'character', 'scout', 'The Scout');
assert.match(fails('rekey', 'character', 'scout', 'cat'), /there's a character "cat" already/);
assert.match(fails('rekey', 'character', 'scout', 'Bad Key'), /isn't a character key/);
const moved = rk('rekey', 'character', 'scout', 'ranger');
assert.match(moved, /examples\/scout -> examples\/ranger/);
assert.ok(!fs.existsSync(path.join(tmp, 'examples/scout')) && fs.existsSync(path.join(tmp, 'examples/ranger/ranger.rig.json')));
assert.match(fs.readFileSync(path.join(tmp, 'rigkit.config.js'), 'utf8'), /examples\/ranger\/ranger\.rig\.json/);
assert.match(fs.readFileSync(path.join(tmp, 'examples/ranger/draw.py'), 'utf8'), /Character\('ranger'/);
assert.strictEqual(json('examples/ranger/ranger.rig.json').name, 'ranger');
assert.ok(json('scenarios/opening.json').actors.every((a) => a.character !== 'scout'));
assert.ok(json('scenarios/opening.json').actors.some((a) => a.character === 'ranger'));
assert.strictEqual(labelOf(labels(), 'character', 'ranger'), 'The Scout');
assert.strictEqual(labelOf(labels('ranger'), 'part', 'armWave'), 'Waving arm');

// The parts document (partdoc.js): old separate files are read, then folded in on the next save.
const ed = path.join(tmp, 'examples/ranger/edits');
fs.writeFileSync(path.join(ed, 'pivots.json'), JSON.stringify({ head: [1, 2] }));
assert.deepStrictEqual(require(path.join(ROOT, 'js/lib/partdoc')).get(path.dirname(ed), 'pivots'), { head: [1, 2] });
rk('label', 'part', 'ranger', 'head', 'Noggin');
assert.ok(!fs.existsSync(path.join(ed, 'pivots.json')));
assert.deepStrictEqual(json('examples/ranger/edits/parts.json').pivots, { head: [1, 2] });
assert.strictEqual(json('examples/ranger/edits/parts.json').labels.head, 'Noggin');

fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 3 });
console.log('naming: ok');
