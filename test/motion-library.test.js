// The studio's motion library: the view picked from the motion, keys returned
// without saving (the preview), and ground kept when a proposal is applied.
'use strict';
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const ROOT = path.join(__dirname, '..');
const M = require('../js/lib/mocap');
const L = require('../js/lib/mocaplib');
const OPS = require('../js/lib/ops');
const view = (id) => { const { file } = L.resolve(id, ROOT, { say: () => {} }); const t = fs.mkdtempSync(path.join(os.tmpdir(), 'rigkit-lib-')); try { return M.detectView(M.load(file, t, {})); } finally { fs.rmSync(t, { recursive: true, force: true }); } };
for (const id of ['walk', 'run', 'kick', 'march']) assert.strictEqual(view(id).view, 'side', id);
for (const id of ['wave', 'cartwheel', 'jump-sideways']) assert.strictEqual(view(id).view, 'front', id);
assert.match(view('cartwheel').why, /sideways/);

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'rigkit-lib-'));
fs.cpSync(ROOT, tmp, { recursive: true, filter: (f) => !/[/\\](\.git|node_modules|\.rigkit|rigkit-verify|rigkit-render)([/\\]|$)/.test(f) });
const CLI = require('../js/lib/cli');
const cfg = ['--config', path.join(tmp, 'rigkit.config.js')];
const poses = path.join(tmp, 'examples', 'scout', 'edits', 'poses.json');
const before = fs.existsSync(poses) ? fs.readFileSync(poses, 'utf8') : null;
let out = ''; const log = console.log; console.log = (s) => { out += s; };
try { CLI.animCmd(['scout', 'from-mocap', 'cartwheel', '--view', 'auto', '--keys', '--json', ...cfg]); } finally { console.log = log; }
const r = JSON.parse(out);
assert.strictEqual(r.detected.view, 'front');
assert.ok(r.keys && Object.keys(r.keys).length >= 4, 'keys returned');
assert.strictEqual(r.loop, false, 'a library action plays once');
assert.strictEqual(fs.existsSync(poses) ? fs.readFileSync(poses, 'utf8') : null, before, 'a preview writes nothing');
assert.strictEqual(OPS.mergeAnim({ poses: {} }, { poses: { hop: { frames: 10, ground: 12.5, parts: {} } } }).poses.hop.ground, 12.5);
console.log('motion library: ok');
