// Cloned views for more facing directions (issue #56): rigkit rig <char> view.
'use strict';
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');
const ROOT = path.join(__dirname, '..');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'rigkit-views-'));
fs.cpSync(ROOT, tmp, { recursive: true, filter: (f) => !/[/\\](\.git|node_modules|\.rigkit|rigkit-verify|rigkit-render)([/\\]|$)/.test(f) });
for (const d of fs.readdirSync(path.join(tmp, 'examples'))) fs.rmSync(path.join(tmp, 'examples', d, 'edits'), { recursive: true, force: true });
const rk = (...a) => execFileSync(process.execPath, [path.join(tmp, 'bin', 'rigkit.js'), ...a], { cwd: tmp, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
const fails = (...a) => { try { rk(...a); return ''; } catch (e) { return e.stderr; } };
const C = require(path.join(tmp, 'js/lib/config'));
const cfg = () => C.load(path.join(tmp, 'rigkit.config.js'));
const scout = () => cfg().characters.find((c) => c.name === 'scout');

const before = JSON.parse(rk('rig', 'scout', 'view', 'list', '--json'));
assert.deepStrictEqual(before.inputs[0].views.map((v) => v.view), ['down', 'up', 'side', 'side']);
// Wrong uses are refused with the reason.
assert.match(fails('rig', 'scout', 'view', 'add', 'dr', '--from', 'nope'), /no view "nope"/);
assert.match(fails('rig', 'scout', 'view', 'add', 'dr', '--from', 'down', '--input', 'facing', '--at', '2'), /facing 2 is side; new views go from 4 on/);
assert.match(fails('rig', 'scout', 'view', 'add', 'dr', '--from', 'down', '--input', 'nope'), /no input that picks views \(facing does\)/);

// downRight: reuses down's motion, at facing 4 and mirrored at 5.
rk('rig', 'scout', 'view', 'add', 'downRight', '--from', 'down', '--input', 'facing', '--mirror');
assert.match(fails('rig', 'scout', 'view', 'add', 'dr', '--from', 'down', '--prefix', 'downRight_'), /are parts already/);
const list = JSON.parse(rk('rig', 'scout', 'view', 'list', '--json'));
assert.deepStrictEqual(list.inputs[0].views.map((v) => `${v.view}${v.mirror ? '~' : ''}`), ['down', 'up', 'side', 'side~', 'downRight', 'downRight~'], 'existing indices unchanged');
const rig = C.readRig(scout());
assert.ok(rig.views.downRight && rig.views.downRight.name === 'downRight_body' || (function f(n) { return n.name === 'downRight_footL' || (n.children || []).some(f); })(rig.views.downRight));
const { resolve, partsOf } = require(path.join(tmp, 'js/lib/states'));
const ch = scout();
const R = resolve(rig, C.setupFor(cfg(), ch), ch.options);
const walk = R.states.find((s) => s.name === 'walk');
assert.deepStrictEqual(walk.pose.downRight_footL, walk.pose.footL, 'the clone moves with the original');
assert.ok(partsOf(rig).downRight_footL.follows === 'footL');
// upRight: its own copy of up's keys, edited apart.
rk('rig', 'scout', 'view', 'add', 'upRight', '--from', 'up', '--input', 'facing', '--mirror', '--tracks', 'copy');
const poses = JSON.parse(fs.readFileSync(path.join(tmp, 'examples/scout/edits/poses.json'), 'utf8'));
assert.ok(poses.walk.parts.upRight_uFootL && poses.walk.parts.upRight_uFootL.y, 'keys copied');
rk('anim', 'scout', 'set', 'walk', 'upRight_uHead', '--rot', '7');
assert.strictEqual(JSON.parse(rk('anim', 'scout', 'show', 'walk', '--json')).parts.uHead.rot === 7, false, 'the original keeps its own keys');
// It builds, renders by facing, and the gait check measures the diagonal views.
rk('build', '--only', 'scout');
const G = require(path.join(tmp, 'js/lib/gaitcheck'));
const g = G.check(tmp, { only: ['scout'], states: ['walk'] })[0];
assert.ok(g.coverage.walk.checked.includes('downRight') && g.coverage.walk.checked.includes('upRight'), JSON.stringify(g.coverage));
// rm takes the view and its copied keys away; the project's indices are as before.
rk('rig', 'scout', 'view', 'rm', 'upRight');
assert.ok(!JSON.parse(fs.readFileSync(path.join(tmp, 'examples/scout/edits/poses.json'), 'utf8')).walk.parts.upRight_uFootL);
assert.deepStrictEqual(JSON.parse(rk('rig', 'scout', 'view', 'list', '--json')).inputs[0].views.slice(0, 4), before.inputs[0].views);
fs.rmSync(tmp, { recursive: true, force: true });
console.log('views: ok');
