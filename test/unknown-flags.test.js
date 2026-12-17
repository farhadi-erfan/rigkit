// An unknown flag is an error that changes nothing, with a hint (it used to be ignored:
// `anim new-state X --like walk` made a blank state and said nothing).
'use strict';
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const ROOT = path.join(__dirname, '..');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'rigkit-flags-'));
fs.cpSync(ROOT, tmp, { recursive: true, filter: (f) => !/[/\\](\.git|node_modules|\.rigkit|rigkit-verify|rigkit-render|mocap)([/\\]|$)/.test(f) });
const CLI = require('../js/lib/cli');
const cfg = ['--config', path.join(tmp, 'rigkit.config.js')];
const poses = path.join(tmp, 'examples', 'scout', 'edits', 'poses.json');
const before = fs.existsSync(poses) ? fs.readFileSync(poses, 'utf8') : null;

assert.throws(() => CLI.animCmd(['scout', 'new-state', 'hop', '--like', 'walk', '--apply', ...cfg]), /unknown flag --like \(did you mean --from\?\)\. Nothing was changed/);
assert.strictEqual(fs.existsSync(poses) ? fs.readFileSync(poses, 'utf8') : null, before, 'nothing written');
assert.throws(() => CLI.animCmd(['scout', 'key', 'walk', 'sEyes', '--at', '0', '--rott', '5', ...cfg]), /--rott \(did you mean --rot\?\)/);
assert.throws(() => CLI.partsCmd(['scout', 'list', '--veiw', 'side', ...cfg]), /parts: unknown flag --veiw \(did you mean --view\?\)/);
assert.throws(() => CLI.mocapCmd(['list', '--zzz']), /mocap: unknown flag --zzz\. /);
// Known flags, the channel flags and the global ones still work.
const log = console.log; console.log = () => {};
try { CLI.animCmd(['scout', 'states', '--json', ...cfg]); CLI.animCmd(['scout', 'key', 'walk', 'sEyes', '--at', '0', '--x', '1', ...cfg]); } finally { console.log = log; }
// The top-level commands too.
const r = spawnSync(process.execPath, [path.join(ROOT, 'bin', 'rigkit.js'), 'check', '--strcit', ...cfg], { cwd: tmp, encoding: 'utf8' });
assert.strictEqual(r.status, 1);
assert.match(r.stderr, /check: unknown flag --strcit \(did you mean --strict\?\)/);
console.log('unknown flags: ok');
