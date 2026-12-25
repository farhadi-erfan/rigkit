// Replacing the character that plays an actor in a scenario: its timing stays,
// and the animations it uses move to the new character by body part (same
// name, else same role); ones the new character has stay its own.
'use strict';
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const ROOT = path.join(__dirname, '..');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'rigkit-recast-'));
fs.cpSync(ROOT, tmp, { recursive: true, filter: (f) => !/[/\\](\.git|node_modules|\.rigkit|rigkit-verify|rigkit-render|mocap)([/\\]|$)/.test(f) });
const cfgFile = path.join(tmp, 'rigkit.config.js');
const SC = require(path.join(tmp, 'js/lib/scenario'));
const C = require(path.join(tmp, 'js/lib/cli'));
const cfg = require(path.join(tmp, 'js/lib/config')).load(cfgFile);
const quiet = (fn) => { const log = console.log; console.log = () => {}; try { return fn(); } finally { console.log = log; } };

// Roles: scout's "body" and cat's "torso" are both the spine.
const scout = C.rolesOf(cfg.characters.find((c) => c.name === 'scout')), cat = C.rolesOf(cfg.characters.find((c) => c.name === 'cat'));
assert.strictEqual(scout.byName.body.key, 'spine|');
assert.ok(cat.byKey['spine|'].some((x) => x.name === 'torso'));

// A scenario: scout walks, then does its action (which cat doesn't have).
let s = SC.blank('swap', { duration: 4 });
s = SC.apply(s, { do: 'actor-add', character: 'scout', state: 'walk' });
s = SC.apply(s, { do: 'clip', actor: 'scout', t: 2, state: 'action' });
SC.write(cfgFile, s);

const r = quiet(() => SC.carryTo(cfgFile, s, 'scout', 'cat'));
const how = Object.fromEntries(r.states.map((x) => [x.state, x]));
assert.strictEqual(how.walk.how, 'its own', 'cat keeps its own walk');
assert.strictEqual(how.action.how, 'copied', JSON.stringify(r));
assert.ok(how.action.byRole && Object.values(how.action.byRole).includes('torso'), 'body went onto torso by role');
const poses = JSON.parse(fs.readFileSync(path.join(tmp, 'examples/cat/edits/poses.json'), 'utf8'));
assert.ok(poses.action && poses.action.parts.torso, 'cat has the action now, on its torso');
assert.ok(fs.existsSync(path.join(cfg.out, 'cat.rigkit.js')), 'cat was rebuilt');

// Switching: the actor remembers who played it.
s = SC.apply(s, { do: 'actor-set', id: 'scout', values: { character: 'cat' } });
assert.strictEqual(s.actors[0].character, 'cat');
assert.deepStrictEqual(s.actors[0].cast, ['scout', 'cat']);
s = SC.apply(s, { do: 'actor-set', id: 'scout', values: { character: 'scout' } });
assert.deepStrictEqual(s.actors[0].cast, ['scout', 'cat'], 'switching back keeps the list');

// Keep both: a copy beside it, with the same clips.
s = SC.apply(s, { do: 'actor-dup', id: 'scout', character: 'cat', as: 'scout-cat', dx: 200 });
assert.deepStrictEqual(s.actors.map((a) => [a.id, a.character]), [['scout', 'scout'], ['scout-cat', 'cat']]);
assert.deepStrictEqual(s.actors[1].clips, s.actors[0].clips);
assert.strictEqual(s.actors[1].x, s.actors[0].x + 200);
assert.throws(() => SC.apply(s, { do: 'actor-dup', id: 'scout', as: 'scout-cat' }), /can't make a copy/);
assert.throws(() => SC.carryTo(cfgFile, s, 'scout', 'nobody'), /no character/);

fs.rmSync(tmp, { recursive: true, force: true });
console.log('recast: ok');
